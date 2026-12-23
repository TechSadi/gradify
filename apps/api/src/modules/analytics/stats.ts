import {
  RESULTS_DISTRIBUTION_BINS,
  RESULTS_QUESTION_TITLE_LENGTH,
  type SessionResults,
} from '@gradify/shared';

/**
 * The maths of a session's results (docs/ARCHITECTURE.md, Results, analytics and exports).
 * Pure, so it can be tested without a database. Scores are Decimal(7, 2) columns, worked with as
 * whole hundredths so that the score bins are exact.
 */

/** A submitted attempt: score and maximum in hundredths of a point. */
export interface ScoredAttempt {
  score: number;
  maxScore: number;
  durationSec: number | null;
}

export type ResultsStats = Pick<SessionResults, 'summary' | 'distribution' | 'questions'>;

export interface StatsInput {
  /** Students who joined the session. */
  participants: number;
  /** Submitted attempts only. */
  attempts: readonly ScoredAttempt[];
  /** The version's questions, in order. */
  questions: readonly { id: string; stem: string }[];
  /** Correct answers in submitted attempts, by question id. */
  correctByQuestion: ReadonlyMap<string, number>;
}

/** A value with at most two decimals (a number, string or Prisma Decimal) in whole hundredths. */
export function toHundredths(value: number | string | { toString(): string }): number {
  // The error of the float is far below half a hundredth, so rounding makes it exact.
  return Math.round(Number(value.toString()) * 100);
}

/** The exact percentage; multiplying first keeps the division exact. */
const percentOf = ({ score, maxScore }: ScoredAttempt): number =>
  maxScore === 0 ? 0 : (score * 100) / maxScore;

const mean = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0) / values.length;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** Average, median and highest score in whole percent, and the average time. */
export function summarize(
  attempts: readonly ScoredAttempt[],
): Omit<SessionResults['summary'], 'submitted' | 'participants'> {
  const percents = attempts.map(percentOf);
  const durations = attempts
    .map(({ durationSec }) => durationSec)
    .filter((durationSec): durationSec is number => durationSec !== null);
  const none = percents.length === 0;
  return {
    averagePercent: none ? null : Math.round(mean(percents)),
    medianPercent: none ? null : Math.round(median(percents)),
    highestPercent: none ? null : Math.round(Math.max(...percents)),
    averageDurationSec: durations.length === 0 ? null : Math.round(mean(durations)),
  };
}

/** 0 for 0–9 %, 1 for 10–19 % … 9 for 90–100 %. A 9/15 (exactly 60 %) is in 60–69. */
export function binOf({ score, maxScore }: ScoredAttempt): number {
  if (maxScore <= 0) return 0;
  // Whole numbers: when the quotient is a whole number the division gives it exactly.
  const bin = Math.floor((score * RESULTS_DISTRIBUTION_BINS) / maxScore);
  return Math.min(RESULTS_DISTRIBUTION_BINS - 1, Math.max(0, bin));
}

/** Submitted attempts per score bin. */
export function distributionOf(attempts: readonly ScoredAttempt[]): number[] {
  const bins = Array.from({ length: RESULTS_DISTRIBUTION_BINS }, () => 0);
  for (const attempt of attempts) bins[binOf(attempt)]!++;
  return bins;
}

/** Whole percent of submitted attempts that got a question right. Null before anyone submits. */
export function percentCorrectOf(correct: number, submitted: number): number | null {
  return submitted === 0 ? null : Math.round((correct * 100) / submitted);
}

/** A question's prompt on one line, cut to RESULTS_QUESTION_TITLE_LENGTH. */
export function questionTitle(stem: string): string {
  const text = stem.replace(/\s+/g, ' ').trim();
  if (text.length <= RESULTS_QUESTION_TITLE_LENGTH) return text;
  return `${text.slice(0, RESULTS_QUESTION_TITLE_LENGTH - 1).trimEnd()}…`;
}

/** Everything the Overview tab shows, from the submitted attempts. */
export function buildStats(input: StatsInput): ResultsStats {
  const submitted = input.attempts.length;
  return {
    summary: { submitted, participants: input.participants, ...summarize(input.attempts) },
    distribution: distributionOf(input.attempts),
    questions: input.questions.map(({ id, stem }, index) => ({
      questionId: id,
      position: index + 1,
      title: questionTitle(stem),
      percentCorrect: percentCorrectOf(input.correctByQuestion.get(id) ?? 0, submitted),
    })),
  };
}
