import { type SessionResults, sessionResultsSchema } from '@gradify/shared';
import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/appError';
import { PrismaService } from '../../prisma/prisma.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { stateAt } from '../exams/examStatus';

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
}
