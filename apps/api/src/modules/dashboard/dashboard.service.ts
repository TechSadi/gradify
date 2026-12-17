import type { DashboardStatsDTO } from '@gradify/shared';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { isActive, stateAt } from '../exams/examStatus';

const DAY_MS = 86_400_000;
const NEW_EXAM_DAYS = 7;
const AVERAGE_DAYS = 30;

interface Averages {
  recent: number | null;
  previous: number | null;
}

/** The dashboard's stat cards. Every query is limited to the signed-in teacher. */
@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async stats(ownerId: string, now = new Date()): Promise<DashboardStatsDTO> {
    const daysAgo = (days: number) => new Date(now.getTime() - days * DAY_MS);

    // One at a time: each is quick, and together they would take every connection of the pool.
    const publishedExams = await this.prisma.exam.count({
      where: { ownerId, status: { not: 'draft' } },
    });
    // Publishing an exam again adds a version, so the first one is when it was published.
    const publishedThisWeek = await this.prisma.examVersion.count({
      where: { versionNo: 1, publishedAt: { gte: daysAgo(NEW_EXAM_DAYS) }, exam: { ownerId } },
    });
    const sessions = await this.prisma.examSession.findMany({
      where: { ownerId, state: { not: 'ended' } },
      select: {
        state: true,
        opensAt: true,
        closesAt: true,
        endsAt: true,
        createdAt: true,
        _count: { select: { participants: true } },
      },
    });
    const usage = await this.prisma.usageCounter.findUnique({
      where: { userId_period: { userId: ownerId, period: now.toISOString().slice(0, 7) } },
      select: { attempts: true },
    });
    const { recent, previous } = await this.averages(
      ownerId,
      daysAgo(AVERAGE_DAYS),
      daysAgo(2 * AVERAGE_DAYS),
    );

    const live = sessions.filter((session) => isActive(stateAt(session, now.getTime())));
    return {
      publishedExams,
      publishedThisWeek,
      activeStudents: live.reduce((total, session) => total + session._count.participants, 0),
      liveSessions: live.length,
      attemptsThisMonth: usage?.attempts ?? 0,
      averageScore: recent,
      averageScoreChange: recent === null || previous === null ? null : recent - previous,
    };
  }

  /** Average score in whole percent since `since`, and between `before` and `since`. */
  private async averages(ownerId: string, since: Date, before: Date): Promise<Averages> {
    const [row] = await this.prisma.$queryRaw<[Averages]>`
      SELECT
        ROUND(AVG(a.score / a.max_score * 100) FILTER (WHERE a.submitted_at >= ${since}))::int
          AS recent,
        ROUND(AVG(a.score / a.max_score * 100) FILTER (WHERE a.submitted_at < ${since}))::int
          AS previous
      FROM attempts a
      JOIN exam_sessions s ON s.id = a.session_id
      WHERE s.owner_id = ${ownerId}::uuid
        AND a.status = 'submitted'
        AND a.submitted_at >= ${before}
        AND a.score IS NOT NULL
        AND a.max_score > 0`;
    return row;
  }
}
