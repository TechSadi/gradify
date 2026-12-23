import type { QuestionType, SessionResults } from '@gradify/shared';
import { formatDay, formatTime } from '@/lib/format';
import { RESULTS } from './messages';

type ResultsSession = SessionResults['session'];
type ResultsQuestion = SessionResults['questions'][number];

/** The Hardest questions card shows this many. */
const HARDEST_COUNT = 4;

/** "11:48": minutes and seconds, minutes past 59 included ("75:00"). */
export function formatDuration(seconds: number | null): string {
  if (seconds === null) return RESULTS.none;
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** "71%", or a dash before anyone has submitted. */
export const formatPercent = (percent: number | null) =>
  percent === null ? RESULTS.none : `${percent}%`;

/** "60–69", and "90–100" for the last of the ten bins. */
export const binRange = (index: number) => `${index * 10}–${index === 9 ? 100 : index * 10 + 9}`;

/** Students can still join or submit: the page follows the roster. */
export const isUnderWay = (session: Pick<ResultsSession, 'state'>) => session.state !== 'ended';

/** "Live classroom · closed 2 Dec, 15:20 · version 3", or without the closing while it runs. */
export function subtitleOf(session: ResultsSession, now: Date): string {
  const parts: string[] = [RESULTS.modes[session.mode]];
  if (!isUnderWay(session) && session.endedAt !== null) {
    const when = `${formatDay(session.endedAt, now)}, ${formatTime(Date.parse(session.endedAt))}`;
    parts.push(RESULTS.closed(when));
  }
  parts.push(RESULTS.version(session.versionNo));
  return parts.join(' · ');
}

/**
 * Every question, hardest first: lowest share correct, then in exam order. Questions with no
 * share yet come last.
 */
export function byDifficulty(questions: readonly ResultsQuestion[]): ResultsQuestion[] {
  return questions.toSorted(
    (a, b) =>
      (a.percentCorrect ?? Infinity) - (b.percentCorrect ?? Infinity) || a.position - b.position,
  );
}

/** The four with the lowest share correct, lowest first; questions with no share are left out. */
export function hardestQuestions(
  questions: readonly ResultsQuestion[],
): (ResultsQuestion & { percentCorrect: number })[] {
  return byDifficulty(questions)
    .filter((q): q is ResultsQuestion & { percentCorrect: number } => q.percentCorrect !== null)
    .slice(0, HARDEST_COUNT);
}

/** "0.64", "−0.09" with a true minus sign, or a dash below the submissions it needs. */
export function formatDiscrimination(value: number | null): string {
  if (value === null) return RESULTS.none;
  const text = Math.abs(value).toFixed(2);
  return value < 0 ? `−${text}` : text;
}

/** "14 / 15", or a dash for a student who hasn't submitted. */
export const formatScore = (score: number | null, maxScore: number | null) =>
  score === null || maxScore === null ? RESULTS.none : `${score} / ${maxScore}`;

/** A typed answer in quotes ("n/2"), as the mockup writes it; an option's text as it is. */
export function formatWrongAnswer(type: QuestionType, answer: string | null): string {
  if (answer === null) return RESULTS.none;
  return type === 'fill_blank' ? `"${answer}"` : answer;
}
