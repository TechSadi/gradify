import type { SubmitReason } from '@gradify/shared';
import { formatTime } from '@/lib/format';
import { SUBMISSIONS } from './messages';

/** As many letters fit the 30 px avatar. */
const MAX_INITIALS = 3;

/** "11 min 28 s", "15 min 00 s", or "9 s" under a minute, as the mockup writes them. */
export function formatLongDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return minutes === 0 ? `${rest} s` : `${minutes} min ${String(rest).padStart(2, '0')} s`;
}

/** "14:05 · 9 s": when a flag happened and how long it lasted, if that was measured. */
export function formatFlagWhen(at: string, durationMs: number | null): string {
  const time = formatTime(Date.parse(at));
  return durationMs === null ? time : `${time} · ${formatLongDuration(durationMs / 1000)}`;
}

/** "Submitted", "Time ran out (auto-submitted)"…, or a dash before the attempt ends. */
export const howItEnded = (reason: SubmitReason | null) =>
  reason === null ? SUBMISSIONS.none : SUBMISSIONS.endings[reason];

/** "Aminata Diallo" → "AD": the first letter of every word, as in the mockup. */
export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_INITIALS)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('');
