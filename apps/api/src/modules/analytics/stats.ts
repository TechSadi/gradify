import {
  type MatchRules,
  normalize,
  RESULTS_COMMON_WRONG_TEXT_MIN,
  RESULTS_DISCRIMINATION_GROUP_SHARE,
  RESULTS_DISCRIMINATION_MIN_SUBMITTED,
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

/** A submitted attempt with its id, which breaks ties when ordering by score. */
export interface IdentifiedAttempt {
  id: string;
  score: number;
  maxScore: number;
}

export type ResultsStats = Pick<SessionResults, 'summary' | 'distribution' | 'questions'>;

/**
 * A question of the version, as far as the stats need it. The answer key is not here: whether an
 * answer is right comes from `answers.is_correct`, set by grading.
 */
export type StatsQuestion = { id: string; stem: string } & (
  | { type: 'mcq'; options: readonly { id: string; text: string }[] }
  | { type: 'true_false' }
  | { type: 'fill_blank'; matchRules: Readonly<MatchRules> }
);

/** One saved answer. It stays inside the service: only aggregates of it leave. */
export interface AnswerRow {
  attemptId: string;
  questionId: string;
  isCorrect: boolean | null;
  response: unknown;
  timeSpentMs: number;
}

export interface StatsInput {
  /** Students who joined the session. */
  participants: number;
  /** Submitted attempts only. */
  attempts: readonly (ScoredAttempt & { id: string })[];
  /** The version's questions, in order. */
  questions: readonly StatsQuestion[];
  /** Saved answers; those of attempts not in `attempts` are left out. */
  answers: readonly AnswerRow[];
}

/** A value with at most two decimals (a number, string or Prisma Decimal) in whole hundredths. */
export function toHundredths(value: number | string | { toString(): string }): number {
  // The error of the float is far below half a hundredth, so rounding makes it exact.
  return Math.round(Number(value.toString()) * 100);
}

/** The exact percentage; multiplying first keeps the division exact. */
export const percentOf = ({
  score,
  maxScore,
}: Pick<ScoredAttempt, 'score' | 'maxScore'>): number =>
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

/**
 * The discrimination index: share correct in the upper 27 % of the class minus share correct in
 * the lower 27 %, from -1 to 1 with two decimals. The groups have round(0.27 × N) attempts (at
 * least 1), ordered by exact score and then attempt id, so ties at the cut-off are stable. An
 * unanswered question counts as wrong. Null under RESULTS_DISCRIMINATION_MIN_SUBMITTED attempts.
 */
export function discriminationOf(
  attempts: readonly IdentifiedAttempt[],
  correct: ReadonlySet<string>,
): number | null {
  const n = attempts.length;
  if (n < RESULTS_DISCRIMINATION_MIN_SUBMITTED) return null;
  const k = Math.max(1, Math.round(RESULTS_DISCRIMINATION_GROUP_SHARE * n));
  const ordered = attempts
    .map((attempt) => ({ id: attempt.id, percent: percentOf(attempt) }))
    .sort((a, b) => b.percent - a.percent || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const correctIn = (group: readonly { id: string }[]) =>
    group.filter(({ id }) => correct.has(id)).length;
  const difference = correctIn(ordered.slice(0, k)) - correctIn(ordered.slice(n - k));
  // Whole hundredths first; `+ 0` turns -0 into 0.
  return Math.round((difference * 100) / k) / 100 + 0;
}

/** Mean time on a question over the answers saved with a time, in whole seconds. */
export function averageTimeOf(timesMs: readonly number[]): number | null {
  const saved = timesMs.filter((ms) => ms > 0);
  return saved.length === 0 ? null : Math.round(mean(saved) / 1000);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The most frequent key, ties going to the first in `order`. Null when nothing counts. */
function mostFrequent(counts: ReadonlyMap<string, number>, order: readonly string[], min = 1) {
  let best: string | null = null;
  let bestCount = 0;
  for (const key of order) {
    const count = counts.get(key) ?? 0;
    if (count >= min && count > bestCount) {
      best = key;
      bestCount = count;
    }
  }
  return best;
}

const tally = (keys: readonly string[]): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return counts;
};

/**
 * The wrong answer given most often, from the wrong answers' responses: the option text (MCQ),
 * "True" or "False", or a typed answer in its normalized form that at least
 * RESULTS_COMMON_WRONG_TEXT_MIN students gave, so one student's own words are never shown. Ties go
 * to option order, True before False, and typed answers alphabetically. Null without one.
 */
export function commonWrongOf(
  question: StatsQuestion,
  responses: readonly unknown[],
): string | null {
  const records = responses.filter(isRecord);
  switch (question.type) {
    case 'mcq': {
      const order = question.options.map(({ id }) => id);
      const chosen = records
        .map(({ optionId }) => optionId)
        .filter((id): id is string => typeof id === 'string');
      const best = mostFrequent(tally(chosen), order);
      return question.options.find(({ id }) => id === best)?.text ?? null;
    }
    case 'true_false': {
      const values = records
        .map(({ value }) => value)
        .filter((value): value is boolean => typeof value === 'boolean')
        .map(String);
      const best = mostFrequent(tally(values), ['true', 'false']);
      return best === null ? null : best === 'true' ? 'True' : 'False';
    }
    case 'fill_blank': {
      const texts = records
        .map(({ text }) => text)
        .filter((text): text is string => typeof text === 'string')
        .map((text) => normalize(text, question.matchRules))
        .filter((text) => text !== '');
      const counts = tally(texts);
      const order = [...counts.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return mostFrequent(counts, order, RESULTS_COMMON_WRONG_TEXT_MIN);
    }
  }
}

/** Competition ranking, highest first: ties share a rank and the next rank skips (1, 2, 2, 4). */
export function rankOf(values: readonly number[]): number[] {
  return values.map((value) => 1 + values.filter((other) => other > value).length);
}

/** Everything the Overview and Questions tabs show, from the submitted attempts. */
export function buildStats(input: StatsInput): ResultsStats {
  const submitted = input.attempts.length;
  const submittedIds = new Set(input.attempts.map(({ id }) => id));
  const byQuestion = new Map<string, AnswerRow[]>();
  for (const answer of input.answers) {
    if (!submittedIds.has(answer.attemptId)) continue;
    const rows = byQuestion.get(answer.questionId) ?? [];
    rows.push(answer);
    byQuestion.set(answer.questionId, rows);
  }

  return {
    summary: { submitted, participants: input.participants, ...summarize(input.attempts) },
    distribution: distributionOf(input.attempts),
    questions: input.questions.map((question, index) => {
      const rows = byQuestion.get(question.id) ?? [];
      const correct = new Set(
        rows.filter((row) => row.isCorrect === true).map((row) => row.attemptId),
      );
      const wrong = rows.filter((row) => row.isCorrect === false).map((row) => row.response);
      return {
        questionId: question.id,
        position: index + 1,
        title: questionTitle(question.stem),
        type: question.type,
        percentCorrect: percentCorrectOf(correct.size, submitted),
        discrimination: discriminationOf(input.attempts, correct),
        averageTimeSec: averageTimeOf(rows.map(({ timeSpentMs }) => timeSpentMs)),
        commonWrongAnswer: commonWrongOf(question, wrong),
      };
    }),
  };
}
