import type { QuestionType } from '@gradify/shared';

// How the report writes numbers: the same as the Results page
// (apps/web/src/features/results/format.ts), so the printout says what the screen says.

/** Shown in place of a value nobody has yet. */
export const NONE = '—';

/** "11:48": minutes and seconds, minutes past 59 included ("75:00"). */
export function formatDuration(seconds: number | null): string {
  if (seconds === null) return NONE;
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** "71%", or a dash before anyone has submitted. */
export const formatPercent = (percent: number | null) => (percent === null ? NONE : `${percent}%`);

/** "60–69", and "90–100" for the last of the ten bins. */
export const binRange = (index: number) => `${index * 10}–${index === 9 ? 100 : index * 10 + 9}`;

/** "0.64", "−0.09" with a true minus sign, or a dash below the submissions it needs. */
export function formatDiscrimination(value: number | null): string {
  if (value === null) return NONE;
  const text = Math.abs(value).toFixed(2);
  return value < 0 ? `−${text}` : text;
}

/** "14 / 15", or a dash for a student who hasn't submitted. */
export const formatScore = (score: number | null, maxScore: number) =>
  score === null ? NONE : `${score} / ${maxScore}`;

/** A typed answer in quotes ("n/2"); an option's text as it is. */
export function formatWrongAnswer(type: QuestionType, answer: string | null): string {
  if (answer === null) return NONE;
  return type === 'fill_blank' ? `"${answer}"` : answer;
}

/** "1,234" */
export const formatCount = (value: number) => value.toLocaleString('en');

const formatters = new Map<string, Intl.DateTimeFormat>();

/** "20 Dec 2026, 15:30": the wall clock of `date` in `timeZone` (a valid IANA zone). */
export function formatDateTime(date: Date, timeZone: string): string {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  return `${part('day')} ${part('month')} ${part('year')}, ${part('hour')}:${part('minute')}`;
}
