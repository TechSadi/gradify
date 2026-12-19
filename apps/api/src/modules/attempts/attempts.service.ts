import {
  type ClientEventAckData,
  type ClientEventPayload,
  type ExamSnapshot,
  examSnapshotSchema,
  GRACE_SEC,
  isPastDeadline,
  MAX_GRACE_SEC,
  buildAttemptOrder,
  scheduledDeadline,
  sessionSettingsSchema,
  type StudentAttempt,
} from '@gradify/shared';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { AuthenticatedParticipant } from '../../common/decorators/currentParticipant.decorator';
import { AppError } from '../../common/errors/appError';
import { uuidv7 } from '../../lib/ids';
import { PrismaService } from '../../prisma/prisma.service';
import { stateAt } from '../exams/examStatus';
import { ACCESS_SELECT } from '../student/access';
import { STUDENT_ATTEMPT_SELECT, toStudentAttempt } from '../student/student.serializer';
import { responseFits } from './responseFit';

// Versions are immutable, so a parsed snapshot can be kept. Bounded: one per running exam or so.
const SNAPSHOT_CACHE_SIZE = 50;

// Only the grace is read for a save; anything unreadable is the default.
const graceSchema = z
  .object({ graceSec: z.int().min(0).max(MAX_GRACE_SEC).catch(GRACE_SEC) })
  .catch({ graceSec: GRACE_SEC });

const START_SESSION_SELECT = {
  ...ACCESS_SELECT,
  id: true,
  mode: true,
  ownerId: true,
  timeLimitSec: true,
  settings: true,
  version: { select: { id: true, snapshot: true, totalPoints: true } },
} as const;

export interface StartResult {
  /** False when the participant had already started: the same attempt comes back. */
  created: boolean;
  attempt: StudentAttempt;
}

type SavePayload = ClientEventPayload<'answer:save'>;

/** Starting, reading and autosaving an attempt (docs/ARCHITECTURE.md, Taking an exam). */
@Injectable()
export class AttemptsService {
  private readonly snapshots = new Map<string, ExamSnapshot>();

  constructor(private readonly prisma: PrismaService) {}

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
    // Live attempts are created when the teacher presses Start (a later step).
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

    const snapshot = examSnapshotSchema.parse(session.version.snapshot);
    const settings = sessionSettingsSchema.parse(session.settings);
    // The id is the shuffle seed, so it is made before the insert.
    const id = uuidv7(now);
    const order = buildAttemptOrder(snapshot, settings, id);
    const period = new Date(now).toISOString().slice(0, 7);

    const created = await this.prisma.transaction(async (tx) => {
      // TODO(phase 6): refuse past the plan's attempts per month (LIMIT_REACHED: attempts).
      const { count } = await tx.attempt.createMany({
        data: {
          id,
          participantId: participant.id,
          sessionId: session.id,
          versionId: session.version.id,
          questionOrder: order.questionOrder,
          optionOrders: order.optionOrders,
          status: 'in_progress',
          startedAt: new Date(now),
          deadlineAt: new Date(scheduledDeadline(now, session.timeLimitSec, closesAt)),
          maxScore: session.version.totalPoints,
        },
        // Two starts at once: the second creates nothing and returns the first one's attempt.
        skipDuplicates: true,
      });
      if (count === 0) return false;
      await tx.usageCounter.upsert({
        where: { userId_period: { userId: session.ownerId, period } },
        create: { userId: session.ownerId, period, attempts: 1 },
        update: { attempts: { increment: 1 } },
      });
      return true;
    });
    // TODO(submit step): arm the deadline timeout for this attempt (DeadlineScheduler).
    return { created, attempt: await this.read(participant, now) };
  }

  /** GET /api/student/attempt: the participant's own attempt, or NOT_FOUND. */
  async read(participant: AuthenticatedParticipant, now = Date.now()): Promise<StudentAttempt> {
    // TODO(submit step): finalize first when the deadline has passed (lazy enforcement).
    const row = await this.prisma.attempt.findFirst({
      where: { participantId: participant.id, sessionId: participant.sessionId },
      select: STUDENT_ATTEMPT_SELECT,
    });
    if (!row) throw new AppError('NOT_FOUND');
    return toStudentAttempt(row, now);
  }

  /** attempt:watch, on every (re)connect: the stored status and the clock. */
  async watch(
    participantId: string,
    attemptId: string,
    now = Date.now(),
  ): Promise<ClientEventAckData['attempt:watch']> {
    // TODO(submit step): finalize first when the deadline has passed, so the client learns of it.
    const attempt = await this.prisma.attempt.findFirst({
      where: { id: attemptId, participantId },
      select: { status: true, deadlineAt: true, session: { select: ACCESS_SELECT } },
    });
    if (!attempt) throw new AppError('NOT_FOUND');
    return {
      status: attempt.status,
      deadlineAt: attempt.deadlineAt?.getTime() ?? null,
      serverNow: now,
      sessionState: stateAt(attempt.session, now),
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
      select: {
        id: true,
        status: true,
        deadlineAt: true,
        versionId: true,
        session: { select: { pausedAt: true, settings: true } },
      },
    });
    if (!attempt) throw new AppError('NOT_FOUND');
    if (attempt.status !== 'in_progress') throw new AppError('ATTEMPT_SUBMITTED');
    if (attempt.session.pausedAt) throw new AppError('SESSION_PAUSED');
    const { graceSec } = graceSchema.parse(attempt.session.settings);
    if (
      !attempt.deadlineAt ||
      isPastDeadline({ deadlineAt: attempt.deadlineAt.getTime(), pausedAt: null }, graceSec, now)
    ) {
      // TODO(submit step): finalize the attempt here (lazy enforcement).
      throw new AppError('DEADLINE_PASSED');
    }
    const snapshot = await this.snapshotOf(attempt.versionId);
    const question = snapshot.questions.find(({ id }) => id === payload.questionId);
    if (!question) throw new AppError('QUESTION_NOT_IN_EXAM');
    if (!responseFits(question, payload.response)) throw new AppError('RESPONSE_INVALID');

    const saved = await this.upsertAnswer(payload, now);
    // TODO(live step): queue a batched roster:update with the new answered count.
    if (saved)
      return { savedAt: saved.saved_at.getTime(), clientSeq: saved.client_seq, stale: false };
    return this.staleOrSubmitted(payload);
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

  /** Nothing was written: a newer save exists (stale, not an error), or the attempt just ended. */
  private async staleOrSubmitted(payload: SavePayload): Promise<ClientEventAckData['answer:save']> {
    const stored = await this.prisma.answer.findUnique({
      where: {
        attemptId_questionId: { attemptId: payload.attemptId, questionId: payload.questionId },
      },
      select: { savedAt: true, clientSeq: true },
    });
    if (!stored || stored.clientSeq < payload.clientSeq) throw new AppError('ATTEMPT_SUBMITTED');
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
