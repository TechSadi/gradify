import { MAX_STUDENTS_PER_SESSION } from './constants';

const MB = 1024 * 1024;

/** Limits per plan (SPEC.md, Free-plan limits). Exports are unlimited, so they have no entry. */
export const PLANS = {
  free: {
    examsPublishedPerMonth: 20,
    studentsPerSession: MAX_STUDENTS_PER_SESSION,
    attemptsPerMonth: 1_000,
    ocrPagesPerMonth: 50,
    uploadMaxBytes: 20 * MB,
    questionsPerExam: 200,
    storageBytes: 500 * MB,
    resultHistoryMonths: 12,
  },
} as const;

export type Plan = keyof typeof PLANS;
export type PlanLimit = keyof (typeof PLANS)[Plan];

/** Share of a limit at which the teacher is warned. */
export const USAGE_WARNING_RATIO = 0.8;
