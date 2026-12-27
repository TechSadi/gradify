import {
  PARTICIPANT_FLAG_TYPES,
  type SubmitReason,
  type TimelineEvent,
  type TimelineEventType,
} from '@gradify/shared';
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

export const isFlagType = (type: TimelineEventType) =>
  (PARTICIPANT_FLAG_TYPES as readonly string[]).includes(type);

/** One line of the monitoring timeline: a flag, or the same other event `count` times in a row. */
export interface TimelineEntry {
  /** Unique in the list: two events can share their type and time. */
  key: string;
  type: TimelineEventType;
  count: number;
  /** When the first and the last happened; the same for one event. */
  firstAt: string;
  lastAt: string;
  /** Of a single event, if it was measured. */
  durationMs: number | null;
}

/** The events, oldest first, as lines. Every flag keeps its own, with its duration. */
export function groupTimeline(events: readonly TimelineEvent[]): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  for (const [index, { type, at, durationMs }] of events.entries()) {
    const last = entries.at(-1);
    if (last?.type === type && !isFlagType(type)) {
      last.count += 1;
      last.lastAt = at;
      last.durationMs = null;
    } else {
      entries.push({
        key: `${index}-${type}`,
        type,
        count: 1,
        firstAt: at,
        lastAt: at,
        durationMs,
      });
    }
  }
  return entries;
}

/** "14:05 · 9 s" for one event, "14:05–14:08" for several, or "14:05" within one minute. */
export function formatEntryWhen({ count, firstAt, lastAt, durationMs }: TimelineEntry): string {
  if (count === 1) return formatFlagWhen(firstAt, durationMs);
  const first = formatTime(Date.parse(firstAt));
  const last = formatTime(Date.parse(lastAt));
  return first === last ? first : `${first}–${last}`;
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
