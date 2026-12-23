import {
  answerResponseSchema,
  type AnswerResponse,
  type AttemptResult,
  type ClientEventAckData,
  type ClientEventPayload,
  type ExamSnapshot,
  examSnapshotSchema,
  GRACE_SEC,
  gradeAttempt,
  isPastDeadline,
  MAX_GRACE_SEC,
  buildAttemptOrder,
  type RateLimit,
  RESULT_RATE_LIMIT,
  scheduledDeadline,
  type SessionSettings,
  sessionSettingsSchema,
  type StudentAttempt,
  SUBMIT_RATE_LIMIT,
  type SubmitReason,
} from '@gradify/shared';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import type { AuthenticatedParticipant } from '../../common/decorators/currentParticipant.decorator';
import { AppError } from '../../common/errors/appError';
import { refuseIfOver } from '../../common/guards/rateLimit.guard';
import type { Prisma } from '../../generated/prisma/client';
import { uuidv7 } from '../../lib/ids';
import { KeyedLock } from '../../lib/keyedLock';
import { RATE_LIMIT_STORE, type RateLimitStore, rateLimitKey } from '../../lib/redis';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import { DeadlineScheduler } from '../../realtime/deadlineScheduler';
import { RosterBatcher } from '../../realtime/rosterBatcher';
import { SocketHub } from '../../realtime/socketHub';
import { AnalyticsService } from '../analytics/analytics.service';
import { AuditService } from '../audit/audit.service';
import { stateAt } from '../exams/examStatus';
import { ACCESS_SELECT } from '../student/access';
import {
  ATTEMPT_RESULT_SELECT,
  STUDENT_ATTEMPT_SELECT,
  toAttemptResult,
  toStudentAttempt,
} from '../student/student.serializer';
import { responseFits } from './responseFit';

// Versions are immutable, so a parsed snapshot can be kept. Bounded: one per running exam or so.
const SNAPSHOT_CACHE_SIZE = 50;

// Only the grace is read for a save; anything unreadable is the default.
const graceSchema = z
  .object({ graceSec: z.int().min(0).max(MAX_GRACE_SEC).catch(GRACE_SEC) })
  .catch({ graceSec: GRACE_SEC });

/** The session's grace in seconds; anything unreadable is the default. */
export function graceSecOf(settings: Prisma.JsonValue): number {
  return graceSchema.parse(settings).graceSec;
}

const START_SESSION_SELECT = {
  ...ACCESS_SELECT,
  id: true,
  mode: true,
  ownerId: true,
  timeLimitSec: true,
  settings: true,
  version: { select: { id: true, snapshot: true, totalPoints: true } },
} as const;

/** What creating attempts for a session reads. */
const ATTEMPT_SESSION_SELECT = {
  id: true,
  ownerId: true,
  settings: true,
  version: { select: { id: true, totalPoints: true } },
} as const satisfies Prisma.ExamSessionSelect;
type AttemptSessionRow = Prisma.ExamSessionGetPayload<{ select: typeof ATTEMPT_SESSION_SELECT }>;

/** A session ready to create attempts in: its frozen version and settings, parsed. */
export interface AttemptSession {
  id: string;
  ownerId: string;
  versionId: string;
  maxScore: AttemptSessionRow['version']['totalPoints'];
  snapshot: ExamSnapshot;
  settings: SessionSettings;
}

/** A created attempt and whose it is. */
export interface CreatedAttempt {
  id: string;
  participantId: string;
}

const LIVE_ATTEMPT_SESSION_SELECT = {
  ...ATTEMPT_SESSION_SELECT,
  mode: true,
  state: true,
  endsAt: true,
  pausedAt: true,
} as const satisfies Prisma.ExamSessionSelect;

export interface StartResult {
  /** False when the participant had already started: the same attempt comes back. */
  created: boolean;
  attempt: StudentAttempt;
}

type SavePayload = ClientEventPayload<'answer:save'>;

/** What deciding whether an attempt's time is up needs. */
const DEADLINE_SELECT = {
  id: true,
  status: true,
  deadlineAt: true,
  session: { select: { pausedAt: true, settings: true } },
} as const satisfies Prisma.AttemptSelect;
type DeadlineRow = Prisma.AttemptGetPayload<{ select: typeof DEADLINE_SELECT }>;

const FINALIZE_SELECT = {
  ...DEADLINE_SELECT,
  ...ATTEMPT_RESULT_SELECT,
  participantId: true,
  sessionId: true,
  startedAt: true,
  pausedMs: true,
} as const satisfies Prisma.AttemptSelect;
type FinalizeRow = Prisma.AttemptGetPayload<{ select: typeof FINALIZE_SELECT }>;

/** Who submitted: the student themselves, or the server (time, teacher, window, violations). */
export type FinalizeActor =
  { actorType: 'student'; actorId: string } | { actorType: 'system'; actorId: null };

const SYSTEM: FinalizeActor = { actorType: 'system', actorId: null };

export interface FinalizeOptions {
  /** The student's key, stored with the first submit. */
  submitKey?: string;
  actor?: FinalizeActor;
}

export interface FinalizeOutcome {
  result: AttemptResult;
  /** False when the attempt was already submitted: nothing was written or sent. */
  transitioned: boolean;
}

type Locked =
  (FinalizeOutcome & { participantId?: string; sessionId?: string }) | { notDue: number | null };

/**
 * Starting, reading, autosaving and submitting an attempt (docs/ARCHITECTURE.md, Taking an exam,
 * Submit, The clock).
 */
@Injectable()
export class AttemptsService implements OnModuleInit {
  private readonly snapshots = new Map<string, ExamSnapshot>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly scheduler: DeadlineScheduler,
    private readonly lock: KeyedLock,
    private readonly hub: SocketHub,
    private readonly roster: RosterBatcher,
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
    private readonly analytics: AnalyticsService,
  ) {}

  /** Timers and sweeps submit through here; the scheduler can't depend on this module. */
  onModuleInit(): void {
    this.scheduler.setFinalizer((attemptId) => this.finalizeIfOverdue(attemptId));
  }

  /**
   * Scheduled exams: the student pressed Start after reading the instructions. Starting again
   * (a refresh, a second tab) returns the attempt that exists, with its deadline unchanged.
   */
  async start(participant: AuthenticatedParticipant, now = Date.now()): Promise<StartResult> {
    if (await this.hasAttempt(participant)) {
      return { created: false, attempt: await this.read(participant, now) };
    }
    const session = await this.prisma.examSession.findFirst({
      where: { id: participant.sessionId },
      select: START_SESSION_SELECT,
    });
    if (!session) throw new AppError('NOT_FOUND');
    // Live attempts are created by Start (SessionCommandsService) or a late join.
    const closesAt = session.closesAt?.getTime();
    if (session.mode !== 'scheduled' || closesAt === undefined) {
      throw new AppError('INVALID_TRANSITION');
    }
    const state = stateAt(session, now);
    if (state === 'ended') throw new AppError('EXAM_CLOSED');
    if (state !== 'open') {
      throw new AppError('EXAM_NOT_OPEN', {
        details: { opensAt: session.opensAt?.toISOString() ?? null },
      });
    }

    const target: AttemptSession = {
      id: session.id,
      ownerId: session.ownerId,
      versionId: session.version.id,
      maxScore: session.version.totalPoints,
      snapshot: examSnapshotSchema.parse(session.version.snapshot),
      settings: sessionSettingsSchema.parse(session.settings),
    };
    const deadlineAt = scheduledDeadline(now, session.timeLimitSec, closesAt);
    // Two starts at once: the second creates nothing and returns the first one's attempt.
    const created = await this.prisma.transaction(async (tx) => {
      // The teacher may have ended the exam since the read above. With the row locked, End either
      // waits for this commit (its last pass then submits this attempt) or shows here as ended.
      const [current] = await tx.$queryRaw<{ state: string }[]>`
        SELECT state::text AS state FROM exam_sessions WHERE id = ${session.id}::uuid FOR SHARE`;
      if (!current || current.state === 'ended') throw new AppError('EXAM_CLOSED');
      return this.createAttempts(tx, target, [participant.id], { now, deadlineAt });
    });
    this.attemptsCreated(target, created, deadlineAt);
    return { created: created.length > 0, attempt: await this.read(participant, now) };
  }

  /** A session's frozen version and settings, for createAttempts. Null if it is gone. */
  async attemptSessionOf(sessionId: string): Promise<AttemptSession | null> {
    const row = await this.prisma.examSession.findUnique({
      where: { id: sessionId },
      select: ATTEMPT_SESSION_SELECT,
    });
    return row ? this.toAttemptSession(row) : null;
  }

  /**
   * Creates an in-progress attempt for each participant who has none, in the caller's
   * transaction, and counts them toward the teacher's month. Each id is a UUIDv7 made before the
   * insert, because it is the shuffle seed. Returns the attempts it created: a participant who
   * already has one is skipped.
   */
  async createAttempts(
    tx: Tx,
    session: AttemptSession,
    participantIds: readonly string[],
    { now, deadlineAt }: { now: number; deadlineAt: number },
  ): Promise<CreatedAttempt[]> {
    if (participantIds.length === 0) return [];
    // TODO(phase 6): refuse past the plan's attempts per month (LIMIT_REACHED: attempts).
    const data = participantIds.map((participantId) => {
      const id = uuidv7(now);
      const order = buildAttemptOrder(session.snapshot, session.settings, id);
      return {
        id,
        participantId,
        sessionId: session.id,
        versionId: session.versionId,
        questionOrder: order.questionOrder,
        optionOrders: order.optionOrders,
        status: 'in_progress' as const,
        startedAt: new Date(now),
        deadlineAt: new Date(deadlineAt),
        maxScore: session.maxScore,
      };
    });
    const created = await tx.attempt.createManyAndReturn({
      data,
      // One attempt per participant (unique): an existing one wins and nothing else is created.
      skipDuplicates: true,
      select: { id: true, participantId: true },
    });
    if (created.length > 0) {
      const period = new Date(now).toISOString().slice(0, 7);
      await tx.usageCounter.upsert({
        where: { userId_period: { userId: session.ownerId, period } },
        create: { userId: session.ownerId, period, attempts: created.length },
        update: { attempts: { increment: created.length } },
      });
    }
    return created;
  }

  /**
   * After the commit of createAttempts: arms a timer per attempt, so it is submitted even when
   * the browser is gone (docs/ARCHITECTURE.md, The clock), and queues the roster rows. Pass
   * `armed: false` while the session is paused: its resume arms them.
   */
  attemptsCreated(
    session: Pick<AttemptSession, 'id' | 'settings'>,
    created: readonly CreatedAttempt[],
    deadlineAt: number,
    { armed = true }: { armed?: boolean } = {},
  ): void {
    if (created.length === 0) return;
    this.scheduler.attemptsOpened(created.length);
    for (const { id, participantId } of created) {
      if (armed) this.scheduler.armAttempt(id, deadlineAt + session.settings.graceSec * 1_000);
      this.roster.queue(session.id, participantId);
    }
  }

  /**
   * Late join (docs/ARCHITECTURE.md, Start): a participant of a live exam that is running or
   * paused who has no attempt gets one now, with `deadlineAt = endsAt`. Students who joined after
   * Start (allowLateJoin) and lobby students who were away at Start both land here. Under the
   * session's lock, so it can't interleave with Start, Resume or End. Returns whether it created
   * one.
   */
  async ensureLiveAttempt(
    participantId: string,
    sessionId: string,
    now = Date.now(),
  ): Promise<boolean> {
    return this.lock.run(`session:${sessionId}`, async () => {
      const session = await this.prisma.examSession.findUnique({
        where: { id: sessionId },
        select: LIVE_ATTEMPT_SESSION_SELECT,
      });
      if (!session || session.mode !== 'live' || !session.endsAt) return false;
      const paused = session.state === 'paused';
      const endsAt = session.endsAt.getTime();
      // A running exam past its end is over; the end timer is about to say so.
      if (!paused && (session.state !== 'running' || now >= endsAt)) return false;
      const target = await this.toAttemptSession(session);
      const created = await this.prisma.transaction((tx) =>
        this.createAttempts(tx, target, [participantId], { now, deadlineAt: endsAt }),
      );
      this.attemptsCreated(target, created, endsAt, { armed: !paused });
      return created.length > 0;
    });
  }

  private async toAttemptSession(row: AttemptSessionRow): Promise<AttemptSession> {
    return {
      id: row.id,
      ownerId: row.ownerId,
      versionId: row.version.id,
      maxScore: row.version.totalPoints,
      // Cached: versions are immutable.
      snapshot: await this.snapshotOf(row.version.id),
      settings: sessionSettingsSchema.parse(row.settings),
    };
  }

  /**
   * GET /api/student/attempt: the participant's own attempt. Without one: EXAM_CLOSED once the
   * session has ended (there is nothing left to wait for), NOT_FOUND before.
   */
  async read(participant: AuthenticatedParticipant, now = Date.now()): Promise<StudentAttempt> {
    const where = { participantId: participant.id, sessionId: participant.sessionId };
    let row = await this.prisma.attempt.findFirst({ where, select: STUDENT_ATTEMPT_SELECT });
    // A lobby student who was away at Start: the live exam is running, so they join it late.
    if (!row && (await this.ensureLiveAttempt(participant.id, participant.sessionId, now))) {
      row = await this.prisma.attempt.findFirst({ where, select: STUDENT_ATTEMPT_SELECT });
    }
    if (!row) {
      const session = await this.prisma.examSession.findUnique({
        where: { id: participant.sessionId },
        select: ACCESS_SELECT,
      });
      const ended = session !== null && stateAt(session, now) === 'ended';
      throw new AppError(ended ? 'EXAM_CLOSED' : 'NOT_FOUND');
    }
    if (row.status === 'in_progress' && (await this.enforceDeadline(row.id, now))) {
      // Lazy enforcement: the time was up, so it is answered as submitted.
      const submitted = await this.prisma.attempt.findFirstOrThrow({
        where,
        select: STUDENT_ATTEMPT_SELECT,
      });
      return toStudentAttempt(submitted, now);
    }
    return toStudentAttempt(row, now);
  }

  /** attempt:watch, on every (re)connect: the stored status and the clock. */
  async watch(
    participantId: string,
    attemptId: string,
    now = Date.now(),
  ): Promise<ClientEventAckData['attempt:watch']> {
    const attempt = await this.prisma.attempt.findFirst({
      where: { id: attemptId, participantId },
      select: {
        status: true,
        deadlineAt: true,
        session: { select: { ...ACCESS_SELECT, pausedAt: true } },
      },
    });
    if (!attempt) throw new AppError('NOT_FOUND');
    // Lazy enforcement, so a client back after its deadline learns it was submitted.
    const submitted =
      attempt.status === 'in_progress' && (await this.enforceDeadline(attemptId, now));
    return {
      status: submitted ? 'submitted' : attempt.status,
      deadlineAt: attempt.deadlineAt?.getTime() ?? null,
      serverNow: now,
      sessionState: stateAt(attempt.session, now),
      pausedAt: attempt.session.pausedAt?.getTime() ?? null,
    };
  }

  /**
   * answer:save. Checks, in this order: this participant's attempt (NOT_FOUND), in progress
   * (ATTEMPT_SUBMITTED), session not paused (SESSION_PAUSED), before deadline + grace
   * (DEADLINE_PASSED), question in the version (QUESTION_NOT_IN_EXAM), response fits
   * (RESPONSE_INVALID). Then an upsert that only writes a newer clientSeq.
   */
  async saveAnswer(
    participantId: string,
    payload: SavePayload,
    now = Date.now(),
  ): Promise<ClientEventAckData['answer:save']> {
    const attempt = await this.prisma.attempt.findFirst({
      where: { id: payload.attemptId, participantId },
      select: { ...DEADLINE_SELECT, versionId: true, sessionId: true },
    });
    if (!attempt) throw new AppError('NOT_FOUND');
    if (attempt.status !== 'in_progress') throw new AppError('ATTEMPT_SUBMITTED');
    if (attempt.session.pausedAt) throw new AppError('SESSION_PAUSED');
    if (!attempt.deadlineAt) throw new AppError('DEADLINE_PASSED');
    if (isOverdue(attempt, now)) {
      // Lazy enforcement. The save itself is still refused, as documented.
      await this.enforceDeadline(attempt.id, now).catch(() => false);
      throw new AppError('DEADLINE_PASSED');
    }
    const snapshot = await this.snapshotOf(attempt.versionId);
    const question = snapshot.questions.find(({ id }) => id === payload.questionId);
    if (!question) throw new AppError('QUESTION_NOT_IN_EXAM');
    if (!responseFits(question, payload.response)) throw new AppError('RESPONSE_INVALID');

    const saved = await this.upsertAnswer(payload, now);
    if (saved) {
      // The answered count may have changed: the teacher's row follows in the next batch.
      this.roster.queue(attempt.sessionId, participantId);
      return { savedAt: saved.saved_at.getTime(), clientSeq: saved.client_seq, stale: false };
    }
    return this.staleOrSubmitted(payload);
  }

  /**
   * POST /api/student/attempt/submit. Idempotent: a repeat, with this key or another, returns
   * the stored result. The reason is the server's: `time_up` once the deadline has passed.
   * SESSION_PAUSED while the teacher has paused the exam, unless it was already submitted.
   */
  async submit(participant: AuthenticatedParticipant, submitKey: string): Promise<AttemptResult> {
    await this.countCall('submit', participant.id, SUBMIT_RATE_LIMIT);
    const attemptId = await this.attemptIdOf(participant);
    const { result } = await this.finalize(attemptId, 'student', {
      submitKey,
      actor: { actorType: 'student', actorId: participant.id },
    });
    return result;
  }

  /** GET /api/student/attempt/result: the score once submitted (ATTEMPT_IN_PROGRESS before). */
  async result(participant: AuthenticatedParticipant, now = Date.now()): Promise<AttemptResult> {
    await this.countCall('result', participant.id, RESULT_RATE_LIMIT);
    const row = await this.prisma.attempt.findFirst({
      where: { participantId: participant.id, sessionId: participant.sessionId },
      select: { ...ATTEMPT_RESULT_SELECT, status: true },
    });
    if (!row) throw new AppError('NOT_FOUND');
    if (row.status === 'submitted') return toAttemptResult(row);
    const outcome = row.status === 'in_progress' ? await this.lazyFinalize(row.id, now) : null;
    if (outcome) return outcome.result;
    throw new AppError('ATTEMPT_IN_PROGRESS');
  }

  /**
   * Submits an attempt once (docs/ARCHITECTURE.md, Submit). Under the attempt's lock, so parallel
   * calls queue here instead of holding database connections, then one transaction that starts
   * with SELECT … FOR UPDATE. Grades against the attempt's own frozen version. Sends
   * `attempt:submitted` only when it changed the attempt.
   */
  async finalize(
    attemptId: string,
    reason: SubmitReason,
    options: FinalizeOptions = {},
  ): Promise<FinalizeOutcome> {
    const outcome = await this.finalizeLocked(attemptId, reason, options, false);
    if (!('result' in outcome)) throw new Error('finalize always decides');
    return { result: outcome.result, transitioned: outcome.transitioned };
  }

  /**
   * For timers, sweeps and lazy enforcement: submits with `time_up` only when deadline + grace
   * has passed and the session isn't paused. Otherwise does nothing (re-arming the timer when
   * the deadline moved) and returns null.
   */
  async finalizeIfOverdue(attemptId: string): Promise<FinalizeOutcome | null> {
    const outcome = await this.finalizeLocked(attemptId, 'time_up', {}, true);
    if ('result' in outcome) return { result: outcome.result, transitioned: outcome.transitioned };
    if (outcome.notDue !== null) this.scheduler.armAttempt(attemptId, outcome.notDue);
    return null;
  }

  private async finalizeLocked(
    attemptId: string,
    reason: SubmitReason,
    { submitKey, actor = SYSTEM }: FinalizeOptions,
    onlyIfOverdue: boolean,
  ): Promise<Locked> {
    const outcome = await this.lock.run(`attempt:${attemptId}`, async () => {
      // Loaded before the transaction, so it never waits for a second connection inside one.
      const head = await this.prisma.attempt.findUnique({
        where: { id: attemptId },
        select: { versionId: true, status: true },
      });
      if (!head) throw new AppError('NOT_FOUND');
      const snapshot = head.status === 'in_progress' ? await this.snapshotOf(head.versionId) : null;

      return this.prisma.transaction(async (tx): Promise<Locked> => {
        await tx.$queryRaw`SELECT id FROM attempts WHERE id = ${attemptId}::uuid FOR UPDATE`;
        const row = await tx.attempt.findUniqueOrThrow({
          where: { id: attemptId },
          select: FINALIZE_SELECT,
        });
        if (row.status === 'submitted') {
          return { result: toAttemptResult(row), transitioned: false };
        }
        if (row.status !== 'in_progress' || !snapshot) throw new AppError('INVALID_TRANSITION');
        // Only the student waits for the resume: the teacher may end a paused exam.
        if (reason === 'student' && row.session.pausedAt) throw new AppError('SESSION_PAUSED');
        const now = Date.now();
        if (onlyIfOverdue && !isOverdue(row, now)) return { notDue: dueAt(row) };

        const deadlineAt = row.deadlineAt?.getTime() ?? null;
        // The server picks: past the deadline, a student's submit is a time-up one too.
        const finalReason =
          reason === 'student' && deadlineAt !== null && now >= deadlineAt ? 'time_up' : reason;
        return {
          result: await this.writeResult(tx, row, snapshot, {
            reason: finalReason,
            now,
            submitKey,
            actor,
          }),
          transitioned: true,
          participantId: row.participantId,
          sessionId: row.sessionId,
        };
      });
    });

    if ('result' in outcome && outcome.participantId !== undefined) {
      this.scheduler.attemptClosed(attemptId);
      // Every tab of the student, the one that submitted too (docs/SOCKET-EVENTS.md).
      this.hub.toParticipant(outcome.participantId).emit('attempt:submitted', outcome.result);
      if (outcome.sessionId !== undefined) {
        this.roster.queue(outcome.sessionId, outcome.participantId);
        // The results' cache (docs/ARCHITECTURE.md, Results): coalesced, so ending a session
        // rebuilds it once or twice, not once per student.
        this.analytics.scheduleRebuild(outcome.sessionId);
      }
    }
    return outcome;
  }

  /** Grades, then writes the answers' marks, the attempt and the audit entry. */
  private async writeResult(
    tx: Tx,
    row: FinalizeRow,
    snapshot: ExamSnapshot,
    write: {
      reason: SubmitReason;
      now: number;
      submitKey?: string | undefined;
      actor: FinalizeActor;
    },
  ): Promise<AttemptResult> {
    const stored = await tx.answer.findMany({
      where: { attemptId: row.id },
      select: { questionId: true, response: true },
    });
    const responses = new Map<string, AnswerResponse>();
    for (const { questionId, response } of stored) {
      const parsed = answerResponseSchema.safeParse(response);
      if (parsed.success) responses.set(questionId, parsed.data);
    }
    const grade = gradeAttempt(snapshot.questions, responses);
    const marked = grade.questions.filter(({ questionId }) => responses.has(questionId));
    if (marked.length > 0) {
      await tx.$executeRaw`
        UPDATE answers AS a
        SET is_correct = g.is_correct, points_awarded = g.points
        FROM unnest(
          ${marked.map(({ questionId }) => questionId)}::uuid[],
          ${marked.map(({ isCorrect }) => isCorrect)}::boolean[],
          ${marked.map(({ pointsAwarded }) => pointsAwarded)}::numeric[]
        ) AS g(question_id, is_correct, points)
        WHERE a.attempt_id = ${row.id}::uuid AND a.question_id = g.question_id`;
    }

    // A key another attempt already holds (only a client bug) is not stored, so it can't fail.
    const keyTaken =
      write.submitKey !== undefined &&
      (await tx.attempt.count({ where: { submitKey: write.submitKey } })) > 0;
    const updated = await tx.attempt.update({
      where: { id: row.id },
      data: {
        status: 'submitted',
        submittedAt: new Date(write.now),
        submitReason: write.reason,
        submitKey: keyTaken ? null : (write.submitKey ?? null),
        score: grade.score,
        durationSec: durationSecOf(row, write.now),
      },
      select: ATTEMPT_RESULT_SELECT,
    });
    await this.audit.record(tx, {
      ...write.actor,
      action: 'attempt.submitted',
      targetType: 'attempt',
      targetId: row.id,
      metadata: {
        sessionId: row.sessionId,
        reason: write.reason,
        score: grade.score,
        maxScore: Number(row.maxScore),
      },
    });
    return toAttemptResult(updated);
  }

  /** Finalizes first when the attempt's time is up. True when it is (now) submitted. */
  private async enforceDeadline(attemptId: string, now: number): Promise<boolean> {
    return (await this.lazyFinalize(attemptId, now)) !== null;
  }

  private async lazyFinalize(attemptId: string, now: number): Promise<FinalizeOutcome | null> {
    const row = await this.prisma.attempt.findUnique({
      where: { id: attemptId },
      select: DEADLINE_SELECT,
    });
    if (!row || row.status !== 'in_progress' || !isOverdue(row, now)) return null;
    return this.finalizeIfOverdue(attemptId);
  }

  private async attemptIdOf(participant: AuthenticatedParticipant): Promise<string> {
    const attempt = await this.prisma.attempt.findFirst({
      where: { participantId: participant.id, sessionId: participant.sessionId },
      select: { id: true },
    });
    if (!attempt) throw new AppError('NOT_FOUND');
    return attempt.id;
  }

  /** Per participant, so it is counted here: StudentGuard runs after the per-IP limits. */
  private async countCall(name: string, participantId: string, limit: RateLimit): Promise<void> {
    refuseIfOver(
      await this.store.hit(rateLimitKey(name, participantId), limit.max, limit.windowMs),
    );
  }

  private async hasAttempt(participant: AuthenticatedParticipant): Promise<boolean> {
    const count = await this.prisma.attempt.count({
      where: { participantId: participant.id, sessionId: participant.sessionId },
    });
    return count > 0;
  }

  /**
   * Writes only when there is no answer yet or this clientSeq is newer, and only while the
   * attempt is in progress (a finalize may have committed since the checks). Time spent adds up.
   * Returns nothing when it wrote nothing.
   */
  private async upsertAnswer(
    payload: SavePayload,
    now: number,
  ): Promise<{ saved_at: Date; client_seq: number } | undefined> {
    const { attemptId, questionId, response, clientSeq, timeSpentMs } = payload;
    const rows = await this.prisma.$queryRaw<{ saved_at: Date; client_seq: number }[]>`
      INSERT INTO answers (attempt_id, question_id, response, client_seq, saved_at, time_spent_ms)
      SELECT ${attemptId}::uuid, ${questionId}::uuid, ${JSON.stringify(response)}::jsonb,
             ${clientSeq}::int, ${new Date(now)}::timestamptz, ${timeSpentMs}::int
      WHERE EXISTS (
        SELECT 1 FROM attempts WHERE id = ${attemptId}::uuid AND status = 'in_progress'
      )
      ON CONFLICT (attempt_id, question_id) DO UPDATE SET
        response = EXCLUDED.response,
        client_seq = EXCLUDED.client_seq,
        saved_at = EXCLUDED.saved_at,
        time_spent_ms = answers.time_spent_ms + EXCLUDED.time_spent_ms
      WHERE answers.client_seq < EXCLUDED.client_seq
      RETURNING saved_at, client_seq`;
    return rows[0];
  }

  /**
   * Nothing was written: a newer save exists (stale, not an error), or the attempt ended since the
   * checks. A finalize that landed in between wins over stale (docs/SOCKET-EVENTS.md).
   */
  private async staleOrSubmitted(payload: SavePayload): Promise<ClientEventAckData['answer:save']> {
    const attempt = await this.prisma.attempt.findUnique({
      where: { id: payload.attemptId },
      select: {
        status: true,
        answers: {
          where: { questionId: payload.questionId },
          select: { savedAt: true, clientSeq: true },
        },
      },
    });
    const [stored] = attempt?.answers ?? [];
    if (attempt?.status !== 'in_progress' || !stored || stored.clientSeq < payload.clientSeq) {
      throw new AppError('ATTEMPT_SUBMITTED');
    }
    return { savedAt: stored.savedAt.getTime(), clientSeq: stored.clientSeq, stale: true };
  }

  private async snapshotOf(versionId: string): Promise<ExamSnapshot> {
    const cached = this.snapshots.get(versionId);
    if (cached) return cached;
    const version = await this.prisma.examVersion.findUniqueOrThrow({
      where: { id: versionId },
      select: { snapshot: true },
    });
    const snapshot = examSnapshotSchema.parse(version.snapshot);
    if (this.snapshots.size >= SNAPSHOT_CACHE_SIZE) {
      // Maps keep insertion order: drop the oldest.
      const [oldest] = this.snapshots.keys();
      if (oldest !== undefined) this.snapshots.delete(oldest);
    }
    this.snapshots.set(versionId, snapshot);
    return snapshot;
  }
}

/**
 * How long the student had the exam open to answer: up to the submit, the deadline or the pause
 * it ended in, without the pauses before that (`pausedMs`, added up by each resume).
 */
function durationSecOf(row: FinalizeRow, now: number): number | null {
  if (!row.startedAt) return null;
  const end = Math.min(
    now,
    row.session.pausedAt?.getTime() ?? now,
    row.deadlineAt?.getTime() ?? now,
  );
  return Math.max(0, Math.round((end - row.startedAt.getTime() - row.pausedMs) / 1_000));
}

/** Past deadline + grace, in a session that isn't paused (its clock stands still). */
function isOverdue(row: Pick<DeadlineRow, 'deadlineAt' | 'session'>, now: number): boolean {
  if (!row.deadlineAt || row.session.pausedAt) return false;
  const graceSec = graceSecOf(row.session.settings);
  return isPastDeadline({ deadlineAt: row.deadlineAt.getTime(), pausedAt: null }, graceSec, now);
}

/** When a timer should look again, or null when only a resume can move the deadline. */
function dueAt(row: Pick<DeadlineRow, 'deadlineAt' | 'session'>): number | null {
  if (!row.deadlineAt || row.session.pausedAt) return null;
  return row.deadlineAt.getTime() + graceSecOf(row.session.settings) * 1_000;
}
