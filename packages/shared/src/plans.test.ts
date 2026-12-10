import { describe, expect, it } from 'vitest';
import { MAX_STUDENTS_PER_SESSION } from './constants';
import { PLANS, USAGE_WARNING_RATIO } from './plans';

describe('plans', () => {
  it('has the free-plan limits from SPEC.md', () => {
    expect(PLANS.free).toEqual({
      examsPublishedPerMonth: 20,
      studentsPerSession: 150,
      attemptsPerMonth: 1_000,
      ocrPagesPerMonth: 50,
      uploadMaxBytes: 20_971_520,
      questionsPerExam: 200,
      storageBytes: 524_288_000,
      resultHistoryMonths: 12,
    });
  });

  it('uses the same student cap as the constant', () => {
    expect(PLANS.free.studentsPerSession).toBe(MAX_STUDENTS_PER_SESSION);
  });

  it('warns at 80% of a limit', () => {
    expect(USAGE_WARNING_RATIO).toBe(0.8);
  });
});
