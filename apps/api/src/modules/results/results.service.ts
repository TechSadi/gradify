import {
  RESULTS_TRENDS_LIMIT,
  type SessionResults,
  sessionResultsSchema,
  type SessionStudents,
  sessionStudentsSchema,
  type SessionTrends,
  sessionTrendsSchema,
  type StudentRow,
} from '@gradify/shared';
import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/appError';
import { PrismaService } from '../../prisma/prisma.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { percentOf, rankOf, summarize, toHundredths } from '../analytics/stats';
import { stateAt } from '../exams/examStatus';

/** Unsubmitted rows come after the ranked ones, in this order. */
const STATUS_ORDER: Record<StudentRow['status'], number> = {
  submitted: 0,
  in_progress: 1,
  not_started: 2,
  voided: 3,
};

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'en');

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
    const participants = await this.prisma.participant.findMany({
      where: { sessionId },
      select: {
        id: true,
        name: true,
        attempt: {
          select: {
            status: true,
            score: true,
            maxScore: true,
            durationSec: true,
            submitReason: true,
            violationCount: true,
          },
        },
      },
    });

    const rows = participants.map(({ id, name, attempt }) => {
      const done = attempt?.status === 'submitted' && attempt.score !== null;
      const score = done ? toHundredths(attempt.score!) : null;
      const maxScore = done ? toHundredths(attempt.maxScore) : null;
      return {
        participantId: id,
        name,
        status: attempt?.status ?? 'not_started',
        score: score === null ? null : score / 100,
        maxScore: maxScore === null ? null : maxScore / 100,
        exact: score === null || maxScore === null ? null : percentOf({ score, maxScore }),
        durationSec: done ? attempt.durationSec : null,
        submitReason: done ? attempt.submitReason : null,
        violationCount: attempt?.violationCount ?? 0,
      };
    });
    const ranked = rows.filter((row) => row.exact !== null);
    const ranks = rankOf(ranked.map((row) => row.exact!));
    const rankById = new Map(ranked.map((row, index) => [row.participantId, ranks[index]!]));

    const students = rows
      .map(({ exact, ...row }) => ({
        ...row,
        percent: exact === null ? null : Math.round(exact),
        rank: rankById.get(row.participantId) ?? null,
      }))
      .sort(
        (a, b) =>
          (a.rank ?? Infinity) - (b.rank ?? Infinity) ||
          STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
          byName(a, b),
      );
    // Strict: a per-question field could not get through.
    return sessionStudentsSchema.parse({ students });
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
