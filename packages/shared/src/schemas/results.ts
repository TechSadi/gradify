import { z } from 'zod';
import { SESSION_MODES, SESSION_STATES } from './exam';

/** Score bins of the distribution chart: 0–9, 10–19, … 80–89, 90–100 percent. */
export const RESULTS_DISTRIBUTION_BINS = 10;
/** A question's prompt in the results, as plain text, cut to this length. */
export const RESULTS_QUESTION_TITLE_LENGTH = 200;

const count = z.int().min(0);
const percent = z.int().min(0).max(100).nullable();

/**
 * GET /api/sessions/:id/results, for the session's owner (docs/ARCHITECTURE.md, Results).
 * Aggregates only: no student's answers, and none of the correct answers, accepted alternatives,
 * match rules or explanations. Strict, so nothing else can slip in.
 * Percentages are whole numbers; all are null until someone submits.
 */
export const sessionResultsSchema = z.strictObject({
  session: z.strictObject({
    id: z.uuid(),
    examTitle: z.string(),
    mode: z.enum(SESSION_MODES),
    state: z.enum(SESSION_STATES),
    versionNo: z.int().positive(),
    endedAt: z.iso.datetime().nullable(),
  }),
  summary: z.strictObject({
    submitted: count,
    /** Students who joined the session. */
    participants: count,
    averagePercent: percent,
    medianPercent: percent,
    highestPercent: percent,
    averageDurationSec: count.nullable(),
  }),
  /** Submitted attempts per score bin (RESULTS_DISTRIBUTION_BINS). */
  distribution: z.array(count).length(RESULTS_DISTRIBUTION_BINS),
  /** In the order of the exam version; `position` is 1-based ("Q9"). */
  questions: z.array(
    z.strictObject({
      questionId: z.uuid(),
      position: z.int().positive(),
      title: z.string().max(RESULTS_QUESTION_TITLE_LENGTH),
      /** Share of submitted attempts that got it right; unanswered counts as wrong. */
      percentCorrect: percent,
    }),
  ),
  computedAt: z.iso.datetime(),
});
export type SessionResults = z.infer<typeof sessionResultsSchema>;
