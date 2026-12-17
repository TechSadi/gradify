import { z } from 'zod';

const count = z.int().min(0);

/** The four cards of the dashboard (docs/ARCHITECTURE.md, Dashboard). */
export const dashboardStatsSchema = z.strictObject({
  publishedExams: count,
  publishedThisWeek: count,
  /** Students in the sessions that are live now. */
  activeStudents: count,
  liveSessions: count,
  attemptsThisMonth: count,
  /** Percent, over the last 30 days. Null without submitted attempts. */
  averageScore: z.int().min(0).max(100).nullable(),
  /** Points more or less than the 30 days before. Null when either period has no attempts. */
  averageScoreChange: z.int().min(-100).max(100).nullable(),
});
export type DashboardStatsDTO = z.infer<typeof dashboardStatsSchema>;
