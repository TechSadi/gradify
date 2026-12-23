import type { SessionResults } from '@gradify/shared';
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

/** The four with the lowest share correct, lowest first; questions with no share are left out. */
export function hardestQuestions(
  questions: readonly ResultsQuestion[],
): (ResultsQuestion & { percentCorrect: number })[] {
  return questions
    .filter((q): q is ResultsQuestion & { percentCorrect: number } => q.percentCorrect !== null)
    .toSorted((a, b) => a.percentCorrect - b.percentCorrect || a.position - b.position)
    .slice(0, HARDEST_COUNT);
}
