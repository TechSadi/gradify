import {
  type AttemptStatus,
  type ParticipantDetails,
  participantDetailsSchema,
  RESULTS_TRENDS_LIMIT,
  type SessionResults,
  sessionResultsSchema,
  sessionSettingsSchema,
  type SessionStudents,
  sessionStudentsSchema,
  type SessionTrends,
  sessionTrendsSchema,
  type StudentRow,
  type SubmitReason,
  TIMELINE_EVENT_TYPES,
} from '@gradify/shared';
import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/appError';
import { PrismaService } from '../../prisma/prisma.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { percentOf, rankOf, summarize, toHundredths } from '../analytics/stats';
import { stateAt } from '../exams/examStatus';
import { flagCountOf, loadFlagSummaries, NO_FLAGS } from '../integrity/flagSummary';

/** Unsubmitted rows come after the ranked ones, in this order. */
const STATUS_ORDER: Record<StudentRow['status'], number> = {
  submitted: 0,
  in_progress: 1,
  not_started: 2,
  voided: 3,
};

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'en');

/** One student of the Excel export: totals and times, never a per-question answer. */
export interface ExportStudent {
  name: string;
  status: AttemptStatus;
  /** Points; null until submitted. */
  score: number | null;
  /** The Students tab's rank (shared on a tie); null until submitted. */
  rank: number | null;
  /** Whole percent, as the Students tab; null until submitted. */
  percent: number | null;
  startedAt: Date | null;
  submittedAt: Date | null;
  durationSec: number | null;
  submitReason: SubmitReason | null;
}

/** What the Excel export writes (docs/ARCHITECTURE.md, Exports). */
export interface ResultsExport {
  results: SessionResults;
  /** When the session started; null if it never did. */
  startedAt: Date | null;
  /** The version's total points, for "Score (out of N)". */
  maxScore: number;
  /** In the order of the Students tab. */
  students: ExportStudent[];
}

/** Ranked rows first, then by status and name: the order of the Students tab. */
function studentOrder(
  a: { rank: number | null; status: StudentRow['status']; name: string },
  b: { rank: number | null; status: StudentRow['status']; name: string },
): number {
  return (
    (a.rank ?? Infinity) - (b.rank ?? Infinity) ||
    STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
    byName(a, b)
  );
}

/** A session's results, for its owner (docs/ARCHITECTURE.md, Results, analytics and exports). */
@Injectable()
export class ResultsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly analytics: AnalyticsService,
  ) {}

  /** Another teacher's session is not found, like one that doesn't exist. */
  async forSession(ownerId: string, sessionId: string, now = Date.now()): Promise<SessionResults> {
    const session = await this.prisma.examSession.findFirst({
      where: { id: sessionId, ownerId },
      select: {
        id: true,
        mode: true,
        state: true,
        opensAt: true,
        closesAt: true,
        endsAt: true,
        endedAt: true,
        createdAt: true,
        exam: { select: { title: true } },
        version: { select: { versionNo: true } },
      },
    });
    if (!session) throw new AppError('NOT_FOUND');

    const { computedAt, ...stats } = await this.analytics.getFresh(session.id);
    // Strict: nothing beyond the contract can reach the teacher.
    return sessionResultsSchema.parse({
      session: {
        id: session.id,
        examTitle: session.exam.title,
        mode: session.mode,
        // The state at `now`: a window that closed ends the session before anyone stores it.
        state: stateAt(session, now),
        versionNo: session.version.versionNo,
        endedAt: session.endedAt?.toISOString() ?? null,
      },
      ...stats,
      computedAt,
    });
  }

  /**
   * The Students tab: one row per participant with the attempt's totals and rank. Never a
   * per-question answer: the query reads no answers at all.
   */
  async studentsFor(ownerId: string, sessionId: string): Promise<SessionStudents> {
    await this.ownedSession(ownerId, sessionId);
    const rows = await this.rankedRows(sessionId);

    const students = rows
      .map(({ exact, rank, startedAt: _started, submittedAt: _submitted, ...row }) => ({
        ...row,
        percent: exact === null ? null : Math.round(exact),
        rank,
      }))
      .sort(studentOrder);
    // Strict: a per-question field could not get through.
    return sessionStudentsSchema.parse({ students });
  }

  /**
   * The Excel export: the Overview's aggregates and one row per student with totals and times,
   * in the order of the Students tab. Another teacher's session is not found. Reads no answers
   * beyond the aggregates forSession computes.
   */
  async exportData(ownerId: string, sessionId: string): Promise<ResultsExport> {
    const results = await this.forSession(ownerId, sessionId);
    const session = await this.prisma.examSession.findFirst({
      where: { id: sessionId, ownerId },
      select: { startedAt: true, version: { select: { totalPoints: true } } },
    });
    if (!session) throw new AppError('NOT_FOUND');
    const rows = await this.rankedRows(sessionId);

    return {
      results,
      startedAt: session.startedAt,
      maxScore: toHundredths(session.version.totalPoints) / 100,
      students: rows.sort(studentOrder).map((row) => ({
        name: row.name,
        status: row.status,
        score: row.score,
        percent: row.exact === null ? null : Math.round(row.exact),
        rank: row.rank,
        startedAt: row.startedAt,
        submittedAt: row.submittedAt,
        durationSec: row.durationSec,
        submitReason: row.submitReason,
      })),
    };
  }

  /**
   * The "Student details" pop-up: one participant's totals, times, rank and monitoring
   * timeline, without what is stored with each event (`details`). A participant of another
   * session, or another teacher's session, is not found. Reads no answers at all.
   */
  async participantDetails(
    ownerId: string,
    sessionId: string,
    participantId: string,
  ): Promise<ParticipantDetails> {
    const participant = await this.prisma.participant.findFirst({
      where: { id: participantId, sessionId, session: { ownerId } },
      select: {
        id: true,
        session: {
          select: {
            joinCode: true,
            settings: true,
            version: { select: { totalPoints: true } },
          },
        },
        attempt: {
          select: {
            startedAt: true,
            submittedAt: true,
            maxScore: true,
            integrityEvents: {
              where: { type: { in: [...TIMELINE_EVENT_TYPES] } },
              select: { type: true, at: true, durationMs: true },
              orderBy: [{ at: 'asc' }, { id: 'asc' }],
            },
          },
        },
      },
    });
    if (!participant) throw new AppError('NOT_FOUND');

    // The same rows and ranking as the Students tab, so the rank is the one shown there.
    const rows = await this.rankedRows(sessionId);
    const row = rows.find(({ participantId: id }) => id === participant.id);
    if (!row) throw new AppError('NOT_FOUND');
    const { attempt } = participant;

    // Strict: a per-question field could not get through.
    return participantDetailsSchema.parse({
      participantId: row.participantId,
      name: row.name,
      joinCode: participant.session.joinCode,
      status: row.status,
      score: row.score,
      maxScore: toHundredths(attempt?.maxScore ?? participant.session.version.totalPoints) / 100,
      percent: row.exact === null ? null : Math.round(row.exact),
      startedAt: attempt?.startedAt?.toISOString() ?? null,
      submittedAt: attempt?.submittedAt?.toISOString() ?? null,
      durationSec: row.durationSec,
      submitReason: row.submitReason,
      rank: row.rank,
      rankedCount: rows.filter(({ rank }) => rank !== null).length,
      monitoring: sessionSettingsSchema.parse(participant.session.settings).monitoring,
      flagCount: row.flagCount,
      events: (attempt?.integrityEvents ?? []).map(({ type, at, durationMs }) => ({
        type,
        at: at.toISOString(),
        durationMs,
      })),
    });
  }

  /**
   * Trends: average and median of the most recent sessions of the same exam, by the same owner,
   * newest first. The current session is always among them.
   */
  async trendsFor(ownerId: string, sessionId: string): Promise<SessionTrends> {
    const current = await this.ownedSession(ownerId, sessionId);
    const select = {
      id: true,
      startedAt: true,
      createdAt: true,
      version: { select: { versionNo: true } },
    } as const;
    const sessions = await this.prisma.examSession.findMany({
      where: { examId: current.examId, ownerId },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: RESULTS_TRENDS_LIMIT,
      select,
    });
    if (!sessions.some(({ id }) => id === sessionId)) {
      const own = await this.prisma.examSession.findUniqueOrThrow({
        where: { id: sessionId },
        select,
      });
      sessions.splice(RESULTS_TRENDS_LIMIT - 1, 1, own);
    }
    const attempts = await this.prisma.attempt.findMany({
      where: {
        sessionId: { in: sessions.map(({ id }) => id) },
        status: 'submitted',
        score: { not: null },
      },
      select: { sessionId: true, score: true, maxScore: true },
    });

    return sessionTrendsSchema.parse({
      sessions: sessions.map(({ id, startedAt, createdAt, version }) => {
        const scored = attempts
          .filter((attempt) => attempt.sessionId === id)
          .map(({ score, maxScore }) => ({
            score: toHundredths(score ?? 0),
            maxScore: toHundredths(maxScore),
            durationSec: null,
          }));
        const { averagePercent, medianPercent } = summarize(scored);
        return {
          sessionId: id,
          date: (startedAt ?? createdAt).toISOString(),
          versionNo: version.versionNo,
          submitted: scored.length,
          average: averagePercent,
          median: medianPercent,
          current: id === sessionId,
        };
      }),
    });
  }

  /**
   * Every participant of the session with the attempt's totals, the exact percent and the rank
   * (competition ranking on the exact percent; null until submitted). Unsorted. The caller has
   * checked ownership. Reads no answers.
   */
  private async rankedRows(sessionId: string) {
    const [participants, summaries] = await Promise.all([
      this.prisma.participant.findMany({
        where: { sessionId },
        select: {
          id: true,
          name: true,
          attempt: {
            select: {
              id: true,
              status: true,
              startedAt: true,
              submittedAt: true,
              score: true,
              maxScore: true,
              durationSec: true,
              submitReason: true,
              violationCount: true,
            },
          },
        },
      }),
      loadFlagSummaries(this.prisma, sessionId),
    ]);

    const rows = participants.map(({ id, name, attempt }) => {
      const flags = (attempt && summaries.get(attempt.id)) ?? NO_FLAGS;
      const done = attempt?.status === 'submitted' && attempt.score !== null;
      const score = done ? toHundredths(attempt.score!) : null;
      const maxScore = done ? toHundredths(attempt.maxScore) : null;
      return {
        participantId: id,
        name,
        status: attempt?.status ?? 'not_started',
        startedAt: attempt?.startedAt ?? null,
        submittedAt: attempt?.submittedAt ?? null,
        score: score === null ? null : score / 100,
        maxScore: maxScore === null ? null : maxScore / 100,
        exact: score === null || maxScore === null ? null : percentOf({ score, maxScore }),
        durationSec: done ? attempt.durationSec : null,
        submitReason: done ? attempt.submitReason : null,
        flagCount: flagCountOf(attempt?.violationCount ?? 0, flags),
        noFullscreen: flags.noFullscreen,
      };
    });
    const ranked = rows.filter((row) => row.exact !== null);
    const ranks = rankOf(ranked.map((row) => row.exact!));
    const rankById = new Map(ranked.map((row, index) => [row.participantId, ranks[index]!]));
    return rows.map((row) => ({ ...row, rank: rankById.get(row.participantId) ?? null }));
  }

  /** Another teacher's session is not found, like one that doesn't exist. */
  private async ownedSession(ownerId: string, sessionId: string) {
    const session = await this.prisma.examSession.findFirst({
      where: { id: sessionId, ownerId },
      select: { id: true, examId: true },
    });
    if (!session) throw new AppError('NOT_FOUND');
    return session;
  }
}
