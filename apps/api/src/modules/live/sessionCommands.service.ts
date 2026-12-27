import {
  type ClientEventAckData,
  liveDeadline,
  REJOIN_WINDOW_MIN,
  resumeClock,
  type ServerEventPayloads,
  type SessionEndReason,
  type SubmitReason,
} from '@gradify/shared';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { AppError } from '../../common/errors/appError';
import { KeyedLock } from '../../lib/keyedLock';
import { PrismaService } from '../../prisma/prisma.service';
import { DeadlineScheduler } from '../../realtime/deadlineScheduler';
import { Presence } from '../../realtime/presence';
import { SocketHub } from '../../realtime/socketHub';
import { AttemptsService, graceSecOf } from '../attempts/attempts.service';
import { AuditService } from '../audit/audit.service';
import { EmailService } from '../email/email.service';
import { stateAt } from '../exams/examStatus';
import { LiveService } from './live.service';

/** The reasons a teacher command or a timer ends a session with. */
type EndReason = Extract<SessionEndReason, 'teacher' | 'time'>;

/**
 * Attempts submitted at once when a session ends. Each uses one database connection at a time
 * (never a second one inside its transaction). The pool has 5: the rest stay free for everyone else.
 */
const SUBMIT_CONCURRENCY = 3;

type SessionEvent = 'session:started' | 'session:paused' | 'session:resumed' | 'session:ended';

const SUBMIT_REASON = {
  teacher: 'teacher_ended',
  time: 'time_up',
} as const satisfies Record<EndReason, SubmitReason>;

/**
 * The teacher's session commands, the live end timer and the scheduled window close
 * (docs/ARCHITECTURE.md, Session state machine;
 * docs/SOCKET-EVENTS.md, Events: live classroom). Each runs under the session's lock, checks
 * ownership (NOT_FOUND otherwise) and makes its transition with one conditional UPDATE: no row
 * changed means INVALID_TRANSITION. Events go out after the commit.
 */
@Injectable()
export class SessionCommandsService implements OnModuleInit {
  private readonly logger = new Logger(SessionCommandsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly lock: KeyedLock,
    private readonly live: LiveService,
    private readonly attempts: AttemptsService,
    private readonly audit: AuditService,
    private readonly scheduler: DeadlineScheduler,
    private readonly presence: Presence,
    private readonly hub: SocketHub,
    private readonly email: EmailService,
  ) {}

  /** The scheduler's session timers end sessions through here; it can't import this module. */
  onModuleInit(): void {
    this.scheduler.setLiveEnder((sessionId) => this.endIfDue(sessionId));
    this.scheduler.setWindowCloser((sessionId) => this.closeWindow(sessionId));
  }

  /**
   * session:start: live and in the lobby. Creates an attempt for every participant present, all
   * with `deadlineAt = endsAt`, in the transaction that starts the session.
   */
  start(userId: string, sessionId: string): Promise<ClientEventAckData['session:start']> {
    return this.locked(userId, sessionId, async () => {
      const now = Date.now();
      const session = await this.prisma.examSession.findUniqueOrThrow({
        where: { id: sessionId },
        select: { mode: true, state: true, timeLimitSec: true },
      });
      if (session.mode !== 'live' || session.state !== 'lobby') {
        throw new AppError('INVALID_TRANSITION');
      }
      const joined = await this.prisma.participant.findMany({
        where: { sessionId },
        select: { id: true },
        orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
      });
      const present = joined.map(({ id }) => id).filter((id) => this.presence.isConnected(id));
      if (joined.length === 0) throw new AppError('NO_STUDENTS');
      if (present.length === 0) throw new AppError('NO_STUDENTS_CONNECTED');

      const target = await this.attempts.attemptSessionOf(sessionId);
      if (!target) throw new AppError('NOT_FOUND');
      const endsAt = liveDeadline(now, session.timeLimitSec);
      const created = await this.prisma.transaction(async (tx) => {
        const changed = await tx.$executeRaw`
          UPDATE exam_sessions
          SET state = 'running', started_at = ${new Date(now)}, ends_at = ${new Date(endsAt)},
              paused_at = NULL
          WHERE id = ${sessionId}::uuid AND mode = 'live' AND state = 'lobby'`;
        if (changed === 0) throw new AppError('INVALID_TRANSITION');
        const attempts = await this.attempts.createAttempts(tx, target, present, {
          now,
          deadlineAt: endsAt,
        });
        await this.audit.record(tx, {
          actorType: 'teacher',
          actorId: userId,
          action: 'session.started',
          targetType: 'session',
          targetId: sessionId,
          metadata: { attempts: attempts.length, endsAt: new Date(endsAt).toISOString() },
        });
        return attempts;
      });

      this.attempts.attemptsCreated(target, created, endsAt);
      this.armEnd(sessionId, endsAt, target.settings.graceSec);
      this.broadcast(userId, sessionId, 'session:started', { sessionId, endsAt, serverNow: now });
      return { endsAt, serverNow: now };
    });
  }

  /** session:pause: live, running and before `endsAt`. Saves are refused until resume. */
  pause(userId: string, sessionId: string): Promise<ClientEventAckData['session:pause']> {
    return this.locked(userId, sessionId, async () => {
      const now = Date.now();
      await this.prisma.transaction(async (tx) => {
        const changed = await tx.$executeRaw`
          UPDATE exam_sessions SET state = 'paused', paused_at = ${new Date(now)}
          WHERE id = ${sessionId}::uuid AND mode = 'live' AND state = 'running'
            AND ends_at > ${new Date(now)}`;
        if (changed === 0) throw new AppError('INVALID_TRANSITION');
        await this.audit.record(tx, {
          actorType: 'teacher',
          actorId: userId,
          action: 'session.paused',
          targetType: 'session',
          targetId: sessionId,
        });
      });
      this.broadcast(userId, sessionId, 'session:paused', {
        sessionId,
        pausedAt: now,
        serverNow: now,
      });
      return {};
    });
  }

  /**
   * session:resume: live and paused. Gives back the paused time: `endsAt`, every open attempt's
   * `deadlineAt` (one UPDATE) and `pausedTotalSec` move by it, then the timers are armed again
   * (a timer that fired during the pause did nothing). The same UPDATE adds to each attempt's
   * `pausedMs` the part of the pause after it started, for its duration.
   */
  resume(userId: string, sessionId: string): Promise<ClientEventAckData['session:resume']> {
    return this.locked(userId, sessionId, async () => {
      const now = Date.now();
      const session = await this.prisma.examSession.findUniqueOrThrow({
        where: { id: sessionId },
        select: {
          mode: true,
          state: true,
          endsAt: true,
          pausedAt: true,
          pausedTotalSec: true,
          settings: true,
        },
      });
      if (session.mode !== 'live' || session.state !== 'paused' || !session.endsAt) {
        throw new AppError('INVALID_TRANSITION');
      }
      const { clock, shiftMs } = resumeClock(
        {
          endsAt: session.endsAt.getTime(),
          pausedAt: session.pausedAt?.getTime() ?? null,
          pausedTotalSec: session.pausedTotalSec,
        },
        now,
      );
      // Read before the UPDATE below clears it.
      const pausedAt = session.pausedAt ?? new Date(now);
      const open = await this.prisma.transaction(async (tx) => {
        const changed = await tx.$executeRaw`
          UPDATE exam_sessions
          SET state = 'running', paused_at = NULL, ends_at = ${new Date(clock.endsAt)},
              paused_total_sec = ${clock.pausedTotalSec}
          WHERE id = ${sessionId}::uuid AND mode = 'live' AND state = 'paused'`;
        if (changed === 0) throw new AppError('INVALID_TRANSITION');
        const moved = await tx.$queryRaw<{ id: string; deadline_at: Date }[]>`
          UPDATE attempts
          SET deadline_at = deadline_at + ${shiftMs} * interval '1 millisecond',
              paused_ms = LEAST(2147483647, paused_ms + GREATEST(0, round(1000 * extract(
                epoch FROM ${new Date(now)}::timestamptz
                  - GREATEST(${pausedAt}::timestamptz, started_at)
              ))))::int
          WHERE session_id = ${sessionId}::uuid AND status = 'in_progress'
            AND deadline_at IS NOT NULL
          RETURNING id, deadline_at`;
        await this.audit.record(tx, {
          actorType: 'teacher',
          actorId: userId,
          action: 'session.resumed',
          targetType: 'session',
          targetId: sessionId,
          metadata: { pausedMs: shiftMs },
        });
        return moved;
      });

      const graceMs = graceSecOf(session.settings) * 1_000;
      for (const { id, deadline_at } of open) {
        this.scheduler.armAttempt(id, deadline_at.getTime() + graceMs);
      }
      this.scheduler.armSessionEnd(sessionId, clock.endsAt + graceMs);
      this.broadcast(userId, sessionId, 'session:resumed', {
        sessionId,
        endsAt: clock.endsAt,
        serverNow: now,
      });
      return { endsAt: clock.endsAt, serverNow: now };
    });
  }

  /**
   * session:end: any mode, any state but `ended`. Submits every open attempt with
   * `teacher_ended`, each through `finalize` (its own lock, idempotent), so a student is
   * submitted exactly once even when they submit at the same moment.
   */
  end(userId: string, sessionId: string): Promise<ClientEventAckData['session:end']> {
    return this.locked(userId, sessionId, () =>
      this.endLocked(sessionId, 'teacher', userId, userId),
    );
  }

  /**
   * The live end timer: ends the session with `time` when it is running, not paused and past
   * `endsAt` plus the grace. Too early (the time moved): armed again. Paused: nothing, resume
   * arms it.
   */
  endIfDue(sessionId: string): Promise<void> {
    return this.lock.run(`session:${sessionId}`, async () => {
      const session = await this.prisma.examSession.findUnique({
        where: { id: sessionId },
        select: {
          ownerId: true,
          mode: true,
          state: true,
          endsAt: true,
          pausedAt: true,
          settings: true,
        },
      });
      if (!session || session.mode !== 'live' || session.state !== 'running') return;
      if (session.pausedAt || !session.endsAt) return;
      const dueAt = session.endsAt.getTime() + graceSecOf(session.settings) * 1_000;
      if (Date.now() < dueAt) {
        this.scheduler.armSessionEnd(sessionId, dueAt);
        return;
      }
      await this.endLocked(sessionId, 'time', null, session.ownerId);
    });
  }

  /**
   * The scheduled window close (docs/ARCHITECTURE.md, The clock): ends the session with
   * `window_closed` once `closesAt` has passed, unless it has already ended. `endedAt` is
   * `closesAt`, however late this runs. Open attempts are left to their own timers: their
   * deadline is never after `closesAt`, but their last saves still have the grace. The owner's
   * results-ready email starts after the commit; the close never waits for it.
   */
  closeWindow(sessionId: string): Promise<boolean> {
    return this.lock.run(`session:${sessionId}`, async () => {
      const now = Date.now();
      const closed = await this.prisma.transaction(async (tx) => {
        const [row] = await tx.$queryRaw<{ owner_id: string }[]>`
          UPDATE exam_sessions
          SET state = 'ended', ended_reason = 'window_closed', ended_at = closes_at
          WHERE id = ${sessionId}::uuid AND mode = 'scheduled'
            AND state IN ('scheduled', 'open') AND closes_at <= ${new Date(now)}
          RETURNING owner_id`;
        if (!row) return null;
        await this.audit.record(tx, {
          actorType: 'system',
          actorId: null,
          action: 'session.ended',
          targetType: 'session',
          targetId: sessionId,
          metadata: { reason: 'window_closed' },
        });
        return row;
      });
      if (!closed) return false;
      this.scheduler.sessionEnded(sessionId);
      this.broadcast(closed.owner_id, sessionId, 'session:ended', {
        sessionId,
        reason: 'window_closed',
        serverNow: now,
      });
      // Tracked, so shutdown and tests can wait for it.
      void this.scheduler.track(this.notifyResultsReady(sessionId));
      return true;
    });
  }

  /**
   * participant:allow-rejoin (docs/ARCHITECTURE.md, Other-device resume): any mode, any state
   * but ended. For REJOIN_WINDOW_MIN minutes, joining with the participant's name from a new
   * device rebinds them to it (StudentService). A participant of another session is NOT_FOUND.
   */
  allowRejoin(
    userId: string,
    sessionId: string,
    participantId: string,
  ): Promise<ClientEventAckData['participant:allow-rejoin']> {
    return this.locked(userId, sessionId, async () => {
      const now = Date.now();
      const session = await this.prisma.examSession.findUniqueOrThrow({
        where: { id: sessionId },
        select: { state: true, opensAt: true, closesAt: true, endsAt: true, createdAt: true },
      });
      if (stateAt(session, now) === 'ended') throw new AppError('INVALID_TRANSITION');
      const until = now + REJOIN_WINDOW_MIN * 60_000;
      await this.prisma.transaction(async (tx) => {
        const { count } = await tx.participant.updateMany({
          where: { id: participantId, sessionId },
          data: { rejoinAllowedUntil: new Date(until) },
        });
        if (count === 0) throw new AppError('NOT_FOUND');
        await this.audit.record(tx, {
          actorType: 'teacher',
          actorId: userId,
          action: 'participant.rejoin_allowed',
          targetType: 'participant',
          targetId: participantId,
          metadata: { sessionId, participantId, until: new Date(until).toISOString() },
        });
      });
      return { until };
    });
  }

  /**
   * The results-ready email, only when the owner has it on and a student started. Best effort: a
   * failure is logged and never reaches the close, which would otherwise be tried again.
   */
  private async notifyResultsReady(sessionId: string): Promise<void> {
    try {
      const session = await this.prisma.examSession.findUnique({
        where: { id: sessionId },
        select: {
          exam: { select: { title: true } },
          owner: { select: { id: true, email: true, notifyResultsReady: true } },
          attempts: {
            where: { status: { in: ['in_progress', 'submitted'] } },
            select: { id: true },
            take: 1,
          },
        },
      });
      if (!session?.owner.notifyResultsReady || session.attempts.length === 0) return;
      await this.email.sendResultsReady({
        to: session.owner.email,
        userId: session.owner.id,
        examTitle: session.exam.title,
        sessionId,
      });
    } catch (error) {
      // The error's name only: its message could quote the address.
      const errorCode = error instanceof Error ? error.name : 'Unknown';
      this.logger.warn({ sessionId, errorCode }, 'Could not send the results-ready email');
    }
  }

  private async endLocked(
    sessionId: string,
    reason: EndReason,
    userId: string | null,
    ownerId: string,
  ): Promise<ClientEventAckData['session:end']> {
    const session = await this.prisma.examSession.findUniqueOrThrow({
      where: { id: sessionId },
      select: { state: true },
    });
    if (session.state === 'ended') throw new AppError('INVALID_TRANSITION');

    let submitted = await this.submitOpen(sessionId, reason);
    const now = Date.now();
    await this.prisma.transaction(async (tx) => {
      // Ending releases the join code: the partial unique index covers sessions not ended.
      const changed = await tx.$executeRaw`
        UPDATE exam_sessions
        SET state = 'ended', ended_at = ${new Date(now)}, ended_reason = ${reason}::session_end_reason,
            paused_at = NULL
        WHERE id = ${sessionId}::uuid AND state <> 'ended'`;
      if (changed === 0) throw new AppError('INVALID_TRANSITION');
      await this.audit.record(tx, {
        ...(userId === null
          ? { actorType: 'system', actorId: null }
          : { actorType: 'teacher', actorId: userId }),
        action: 'session.ended',
        targetType: 'session',
        targetId: sessionId,
        metadata: { reason, submitted },
      });
    });
    // A scheduled student who pressed Start while the first pass ran: no one stays open.
    submitted += await this.submitOpen(sessionId, reason);

    this.scheduler.sessionEnded(sessionId);
    this.broadcast(ownerId, sessionId, 'session:ended', { sessionId, reason, serverNow: now });
    return { submitted };
  }

  /**
   * Finalizes each open attempt of the session, SUBMIT_CONCURRENCY at a time. Counts the
   * transitions. When one fails, no more start, those in flight settle, and it throws the first
   * failure: the session isn't ended and the caller can try again.
   */
  private async submitOpen(sessionId: string, reason: EndReason): Promise<number> {
    const open = await this.prisma.attempt.findMany({
      where: { sessionId, status: 'in_progress' },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    let submitted = 0;
    const failures: unknown[] = [];
    // The workers share one iterator, so each attempt is taken once.
    const queue = open.values();
    const worker = async () => {
      for (const { id } of queue) {
        try {
          const { transitioned } = await this.attempts.finalize(id, SUBMIT_REASON[reason], {
            actor: { actorType: 'system', actorId: null },
          });
          if (transitioned) submitted++;
        } catch (error) {
          failures.push(error);
        }
        if (failures.length > 0) return;
      }
    };
    await Promise.all(Array.from({ length: SUBMIT_CONCURRENCY }, worker));
    if (failures.length > 0) throw failures[0];
    return submitted;
  }

  /** Under the session's lock, for its owner only. */
  private locked<T>(userId: string, sessionId: string, run: () => Promise<T>): Promise<T> {
    return this.lock.run(`session:${sessionId}`, async () => {
      await this.live.assertOwner(userId, sessionId);
      return run();
    });
  }

  private armEnd(sessionId: string, endsAt: number, graceSec: number): void {
    this.scheduler.armSessionEnd(sessionId, endsAt + graceSec * 1_000);
  }

  /**
   * To the session's students and its watching teacher; and sessions:changed to every page of
   * the owner (the sessions list and the dashboard).
   */
  private broadcast<E extends SessionEvent>(
    ownerId: string,
    sessionId: string,
    event: E,
    payload: ServerEventPayloads[E],
  ): void {
    this.hub.toSessionStudents(sessionId).emit(event, payload);
    this.hub.toSessionTeachers(sessionId).emit(event, payload);
    this.hub.toTeacher(ownerId).emit('sessions:changed', { sessionId });
  }
}
