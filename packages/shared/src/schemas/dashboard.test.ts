import { describe, expect, it } from 'vitest';
import { dashboardStatsSchema } from './dashboard';

const stats = {
  publishedExams: 8,
  publishedThisWeek: 2,
  activeStudents: 38,
  liveSessions: 1,
  attemptsThisMonth: 412,
  averageScore: 71,
  averageScoreChange: 4,
};

describe('dashboardStatsSchema', () => {
  it('accepts the numbers of the four cards', () => {
    expect(dashboardStatsSchema.parse(stats)).toEqual(stats);
  });

  it('has no average without attempts, and the change may be negative', () => {
    const none = { ...stats, averageScore: null, averageScoreChange: null };
    expect(dashboardStatsSchema.parse(none)).toEqual(none);
    expect(dashboardStatsSchema.safeParse({ ...stats, averageScoreChange: -9 }).success).toBe(true);
  });

  it('refuses anything else', () => {
    expect(dashboardStatsSchema.safeParse({ ...stats, ownerId: 'x' }).success).toBe(false);
  });
});
