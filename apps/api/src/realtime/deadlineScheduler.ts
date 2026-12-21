import {
  GRACE_SEC,
  MAX_GRACE_SEC,
  MAX_TIMEOUT_MS,
  type SubmitReason,
  SWEEP_INTERVAL_MS,
} from '@gradify/shared';
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationBootstrap,
  Optional,
} from '@nestjs/common';
import { KeyedLock } from '../lib/keyedLock';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SocketHub } from './socketHub';

/** Options, a provider so tests can sweep more often. */
export const SCHEDULER_OPTIONS = Symbol('SCHEDULER_OPTIONS');
export interface SchedulerOptions {
  sweepIntervalMs?: number;
  /** Epoch milliseconds. */
  now?: () => number;
  /** Off only in tests that run the app without a database. */
  bootRecovery?: boolean;
}

/** Submits one attempt. AttemptsService registers it (the scheduler can't import that module). */
export type Finalizer = (attemptId: string, reason: SubmitReason) => Promise<unknown>;

/**
 * Ends a live session with reason `time` if it is running, not paused and past `endsAt` plus the
 * grace; otherwise does nothing (re-arming when the time moved). SessionCommandsService registers
 * it, for the same reason as the finalizer.
 */
export type LiveEnder = (sessionId: string) => Promise<unknown>;

/** Auto-submit without the browser (docs/ARCHITECTURE.md, The clock). */
export interface Scheduler {
  /** One timeout per attempt at `dueAt` (its deadline plus the grace); arming again replaces it. */
  armAttempt(attemptId: string, dueAt: number): void;
  /** Ends a scheduled session with `window_closed` at `closesAt`. */
  armWindowClose(sessionId: string, closesAt: number): void;
  /**
   * Ends a running live session with `time` at `dueAt` (its `endsAt` plus the grace); arming
   * again replaces it, so resume moves it. A pause leaves it: the ender finds nothing due.
   */
  armSessionEnd(sessionId: string, dueAt: number): void;
  /** The session ended: its end timer goes. */
  sessionEnded(sessionId: string): void;
  /** An attempt started: the sweeper runs while at least one is open. */
  attemptOpened(): void;
  /** A live start opened `count` attempts at once. */
  attemptsOpened(count: number): void;
  /** An attempt was submitted: its timer goes, and the sweeper stops when none is open. */
  attemptClosed(attemptId?: string): void;
  setFinalizer(finalizer: Finalizer): void;
  setLiveEnder(ender: LiveEnder): void;
  stop(): void;
}

// Read the same way as the attempts service reads it: a number, clamped, else the default.
const GRACE_SQL = Prisma.sql`
  CASE WHEN jsonb_typeof(s.settings -> 'graceSec') = 'number'
    THEN LEAST(GREATEST((s.settings ->> 'graceSec')::float8, 0), ${MAX_GRACE_SEC}::float8)
    ELSE ${GRACE_SEC}::float8 END`;

/** Attempts finalized per sweep; the rest wait for the next one. */
const SWEEP_BATCH = 500;

type Timers = Map<string, NodeJS.Timeout>;

@Injectable()
export class DeadlineScheduler
  implements Scheduler, OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger('DeadlineScheduler');
  private readonly attemptTimers: Timers = new Map();
  private readonly windowTimers: Timers = new Map();
  private readonly sessionEndTimers: Timers = new Map();
  private readonly inFlight = new Set<Promise<unknown>>();
  private readonly sweepIntervalMs: number;
  private readonly now: () => number;
  private open = 0;
  private sweeper: NodeJS.Timeout | null = null;
  private sweeping: Promise<void> | null = null;
  private recovered: Promise<void> = Promise.resolve();
  private finalizer: Finalizer | null = null;
  private liveEnder: LiveEnder | null = null;
  private stopped = false;
  private readonly bootRecovery: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly lock: KeyedLock,
    @Optional() @Inject(SCHEDULER_OPTIONS) options: SchedulerOptions = {},
    // Global and without dependencies, so no cycle. Missing in unit tests that don't need it.
    @Optional() private readonly hub?: SocketHub,
  ) {
    this.sweepIntervalMs = options.sweepIntervalMs ?? SWEEP_INTERVAL_MS;
    this.now = options.now ?? (() => Date.now());
    this.bootRecovery = options.bootRecovery ?? true;
  }

  /** Attempts in progress, as far as this process knows. */
  get openAttempts(): number {
    return this.open;
  }

  isSweeping(): boolean {
    return this.sweeper !== null;
  }

  setFinalizer(finalizer: Finalizer): void {
    this.finalizer = finalizer;
  }

  setLiveEnder(ender: LiveEnder): void {
    this.liveEnder = ender;
  }

  armAttempt(attemptId: string, dueAt: number): void {
    this.arm(this.attemptTimers, attemptId, dueAt, () => {
      void this.track(this.finalizeSafely(attemptId, 'time_up'));
    });
  }

  armWindowClose(sessionId: string, closesAt: number): void {
    this.arm(this.windowTimers, sessionId, closesAt, () => {
      void this.track(this.closeWindowSafely(sessionId));
    });
  }

  armSessionEnd(sessionId: string, dueAt: number): void {
    this.arm(this.sessionEndTimers, sessionId, dueAt, () => {
      void this.track(this.endLiveIfDue(sessionId));
    });
  }

  sessionEnded(sessionId: string): void {
    this.clear(this.sessionEndTimers, sessionId);
  }

  attemptOpened(): void {
    this.attemptsOpened(1);
  }

  attemptsOpened(count: number): void {
    if (count <= 0) return;
    this.open += count;
    this.startSweeper();
  }

  attemptClosed(attemptId?: string): void {
    if (attemptId !== undefined) this.clear(this.attemptTimers, attemptId);
    this.open = Math.max(0, this.open - 1);
    if (this.open === 0) this.stopSweeper();
  }

  /**
   * Boot recovery, in the background so the API starts while the database wakes up: counts the
   * open attempts, submits the overdue ones, arms the others and the scheduled windows, ends
   * windows that closed while the process was down, and arms or ends running live sessions.
   */
  onApplicationBootstrap(): void {
    if (!this.bootRecovery) return;
    this.recovered = this.track(this.recover());
  }

  /** Resolves when boot recovery has finished (or failed and logged). */
  whenRecovered(): Promise<void> {
    return this.recovered;
  }

  /** Before Prisma disconnects: no new work, and what is running finishes. */
  async beforeApplicationShutdown(): Promise<void> {
    this.stop();
    await Promise.allSettled([...this.inFlight]);
  }

  stop(): void {
    this.stopped = true;
    this.stopSweeper();
    for (const timers of [this.attemptTimers, this.windowTimers, this.sessionEndTimers]) {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    }
  }

  /** One sweep: submits every attempt past its deadline and grace. Never throws. */
  sweep(): Promise<void> {
    this.sweeping ??= this.track(
      (async () => {
        try {
          const overdue = await this.overdueAttemptIds();
          for (const id of overdue) {
            if (this.stopped) break;
            await this.finalizeSafely(id, 'time_up');
          }
          // Nothing due: take the database's count, so a missed close can't keep it polling.
          if (overdue.length === 0 && !this.stopped) this.syncOpen(await this.countOpen());
        } catch (error) {
          this.logger.error({ err: error }, 'The deadline sweep failed');
        } finally {
          this.sweeping = null;
        }
      })(),
    );
    return this.sweeping;
  }

  /**
   * Ends a scheduled session whose window has closed. Under the session's lock, and only from a
   * state that can end, so a teacher command at the same moment wins or loses cleanly.
   */
  async closeWindow(sessionId: string): Promise<boolean> {
    const ended = await this.lock.run(`session:${sessionId}`, async () => {
      const changed = await this.prisma.$executeRaw`
        UPDATE exam_sessions
        SET state = 'ended', ended_reason = 'window_closed', ended_at = closes_at
        WHERE id = ${sessionId}::uuid AND mode = 'scheduled'
          AND state IN ('scheduled', 'open') AND closes_at <= ${new Date(this.now())}`;
      return changed > 0;
    });
    if (ended) await this.tellOwner(sessionId);
    return ended;
  }

  /** sessions:changed to the owner's pages. The close stands even when this fails. */
  private async tellOwner(sessionId: string): Promise<void> {
    if (!this.hub) return;
    try {
      const session = await this.prisma.examSession.findUnique({
        where: { id: sessionId },
        select: { ownerId: true },
      });
      if (session) this.hub.toTeacher(session.ownerId).emit('sessions:changed', { sessionId });
    } catch (error) {
      this.logger.error({ err: error, sessionId }, 'Telling the owner about the close failed');
    }
  }

  private async recover(): Promise<void> {
    try {
      // The count already holds any attempt this process opened since boot: set, never add.
      this.syncOpen(await this.countOpen());

      const overdue = await this.overdueAttemptIds();
      for (const id of overdue) {
        if (this.stopped) return;
        await this.finalizeSafely(id, 'time_up');
      }

      for (const { id, due_at } of await this.upcomingAttempts()) {
        this.armAttempt(id, due_at.getTime());
      }

      let closed = 0;
      for (const { id, closes_at } of await this.openWindows()) {
        if (closes_at.getTime() <= this.now()) {
          if (await this.closeWindowSafely(id)) closed++;
        } else {
          this.armWindowClose(id, closes_at.getTime());
        }
      }

      let liveEnded = 0;
      for (const { id, due_at } of await this.runningLiveSessions()) {
        if (this.stopped) return;
        if (due_at.getTime() <= this.now()) {
          await this.endLiveIfDue(id);
          liveEnded++;
        } else {
          this.armSessionEnd(id, due_at.getTime());
        }
      }

      if (overdue.length > 0 || closed > 0 || liveEnded > 0) {
        this.logger.log({ overdue: overdue.length, closed, liveEnded }, 'Boot recovery caught up');
      }
      this.startSweeper();
    } catch (error) {
      this.logger.error({ err: error }, 'Boot recovery failed');
    }
  }

  /** Attempts in progress with a deadline, across every process. */
  private async countOpen(): Promise<number> {
    const [counted] = await this.prisma.$queryRaw<{ count: bigint }[]>`
      SELECT count(*) AS count FROM attempts
      WHERE status = 'in_progress' AND deadline_at IS NOT NULL`;
    return Number(counted?.count ?? 0);
  }

  private syncOpen(count: number): void {
    this.open = count;
    if (this.open === 0) this.stopSweeper();
  }

  /** In progress, past deadline + grace, and not in a paused session (its clock stands still). */
  private async overdueAttemptIds(): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT a.id FROM attempts a JOIN exam_sessions s ON s.id = a.session_id
      WHERE a.status = 'in_progress' AND a.deadline_at IS NOT NULL AND s.paused_at IS NULL
        AND a.deadline_at + make_interval(secs => ${GRACE_SQL}) < ${new Date(this.now())}
      ORDER BY a.deadline_at
      LIMIT ${SWEEP_BATCH}`;
    return rows.map(({ id }) => id);
  }

  private upcomingAttempts(): Promise<{ id: string; due_at: Date }[]> {
    return this.prisma.$queryRaw`
      SELECT a.id, a.deadline_at + make_interval(secs => ${GRACE_SQL}) AS due_at
      FROM attempts a JOIN exam_sessions s ON s.id = a.session_id
      WHERE a.status = 'in_progress' AND a.deadline_at IS NOT NULL AND s.paused_at IS NULL`;
  }

  private openWindows(): Promise<{ id: string; closes_at: Date }[]> {
    return this.prisma.$queryRaw`
      SELECT id, closes_at FROM exam_sessions
      WHERE mode = 'scheduled' AND state IN ('scheduled', 'open') AND closes_at IS NOT NULL`;
  }

  /** Running live sessions with their end time plus grace. Paused ones wait for a resume. */
  private runningLiveSessions(): Promise<{ id: string; due_at: Date }[]> {
    return this.prisma.$queryRaw`
      SELECT s.id, s.ends_at + make_interval(secs => ${GRACE_SQL}) AS due_at
      FROM exam_sessions s
      WHERE s.mode = 'live' AND s.state = 'running' AND s.paused_at IS NULL
        AND s.ends_at IS NOT NULL`;
  }

  private async endLiveIfDue(sessionId: string): Promise<void> {
    if (!this.liveEnder) {
      this.logger.error({ sessionId }, 'No live ender registered; the session is not ended');
      return;
    }
    try {
      await this.liveEnder(sessionId);
    } catch (error) {
      this.logger.error({ err: error, sessionId }, 'Ending the live session failed');
    }
  }

  private async finalizeSafely(attemptId: string, reason: SubmitReason): Promise<void> {
    if (!this.finalizer) {
      this.logger.error({ attemptId }, 'No finalizer registered; the attempt waits for the sweep');
      return;
    }
    try {
      await this.finalizer(attemptId, reason);
    } catch (error) {
      // The next sweep tries again.
      this.logger.error({ err: error, attemptId }, 'Auto-submit failed');
    }
  }

  private async closeWindowSafely(sessionId: string): Promise<boolean> {
    try {
      return await this.closeWindow(sessionId);
    } catch (error) {
      this.logger.error({ err: error, sessionId }, 'Closing the window failed');
      return false;
    }
  }

  /**
   * setTimeout takes at most MAX_TIMEOUT_MS: longer waits are capped and armed again. A timer
   * can also run a little before `now()` reaches `dueAt` (Node fires on its own clock); then the
   * rest is waited out, so the work never runs early and finds nothing due.
   */
  private arm(timers: Timers, key: string, dueAt: number, fire: () => void): void {
    if (this.stopped) return;
    this.clear(timers, key);
    const delay = Math.max(0, dueAt - this.now());
    const timer = setTimeout(
      () => {
        timers.delete(key);
        if (this.now() < dueAt) this.arm(timers, key, dueAt, fire);
        else fire();
      },
      Math.min(delay, MAX_TIMEOUT_MS),
    );
    // Timers never keep the process (or Jest) alive.
    timer.unref();
    timers.set(key, timer);
  }

  private clear(timers: Timers, key: string): void {
    const timer = timers.get(key);
    if (timer === undefined) return;
    clearTimeout(timer);
    timers.delete(key);
  }

  private startSweeper(): void {
    if (this.sweeper || this.stopped || this.open === 0) return;
    this.sweeper = setInterval(() => void this.sweep(), this.sweepIntervalMs);
    this.sweeper.unref();
  }

  private stopSweeper(): void {
    if (!this.sweeper) return;
    clearInterval(this.sweeper);
    this.sweeper = null;
  }

  private track<T>(promise: Promise<T>): Promise<T> {
    this.inFlight.add(promise);
    void promise.finally(() => this.inFlight.delete(promise)).catch(() => undefined);
    return promise;
  }
}

/** The scheduler and the lock, on Prisma only, so AttemptsModule and RealtimeModule can share it. */
@Module({
  providers: [KeyedLock, DeadlineScheduler, { provide: SCHEDULER_OPTIONS, useValue: {} }],
  exports: [KeyedLock, DeadlineScheduler],
})
export class SchedulerModule {}
