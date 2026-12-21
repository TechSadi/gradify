import {
  formatJoinCode,
  type SessionListItem,
  type SessionTab,
  sessionTabOf,
} from '@gradify/shared';
import { APP_URL } from '@/config';
import { formatDateTime, formatDay, formatDayLabel, formatTime } from '@/lib/format';
import { SESSIONS } from './messages';

// How a session reads in the table and the banners (DESIGN-NOTES 2.2, row 14).

const { when, students, banner } = SESSIONS;

const timeOf = (iso: string) => formatTime(Date.parse(iso));
const isSameDay = (a: string, b: string) =>
  new Date(a).toDateString() === new Date(b).toDateString();

/** "18:00" today, else "Fri 11 Dec, 18:00". */
export const shortDateTime = (iso: string, now: Date) =>
  isSameDay(iso, now.toISOString()) ? timeOf(iso) : formatDateTime(iso, now);

/**
 * "Fri 11 Dec, 09:00 to 11:00", with the date on both ends when it closes on another day.
 * `dateTime` writes one end in full.
 */
function windowOf(opensAt: string, closesAt: string, dateTime: (iso: string) => string): string {
  const closes = isSameDay(opensAt, closesAt) ? timeOf(closesAt) : dateTime(closesAt);
  return when.window(dateTime(opensAt), closes);
}

/** The When column. */
export function whenOf(item: SessionListItem, now: Date): string {
  const { state, opensAt, closesAt, startedAt, endedAt, createdAt } = item;
  switch (state) {
    case 'lobby':
      return when.notStarted;
    case 'running':
    case 'paused':
      return startedAt
        ? when.started(formatDayLabel(startedAt, now), timeOf(startedAt))
        : when.notStarted;
    case 'open':
      return closesAt ? when.openUntil(shortDateTime(closesAt, now)) : when.notStarted;
    case 'scheduled':
      if (!opensAt || !closesAt) return SESSIONS.none;
      return windowOf(opensAt, closesAt, (iso) => formatDateTime(iso, now));
    case 'ended': {
      if (opensAt && closesAt) {
        return windowOf(opensAt, closesAt, (iso) => `${formatDay(iso, now)}, ${timeOf(iso)}`);
      }
      if (startedAt) return when.pastStart(formatDay(startedAt, now), timeOf(startedAt));
      return when.pastNotStarted(formatDay(endedAt ?? createdAt, now));
    }
  }
}

/** The Students column. */
export function studentsOf(item: SessionListItem): string {
  switch (sessionTabOf(item.state)) {
    case 'live':
      return students.joined(item.joinedCount);
    case 'upcoming':
      return students.upTo(item.maxStudents);
    case 'past':
      return students.submitted(item.submittedCount);
  }
}

/** The Code column: "482 913", or "—" once the session has ended and the code is free again. */
export const codeOf = ({ state, joinCode }: SessionListItem): string =>
  state !== 'ended' && joinCode ? formatJoinCode(joinCode) : SESSIONS.none;

/** The row's main link. */
export function ctaOf({ id, state }: SessionListItem): { label: string; href: string } {
  return state === 'ended'
    ? { label: SESSIONS.action.results, href: `/sessions/${id}/results` }
    : { label: SESSIONS.action.live, href: `/sessions/${id}/live` };
}

/** The link students open, as the publish page shows it. */
export const joinUrlOf = (joinCode: string) => new URL(`/j/${joinCode}`, APP_URL).href;

const timeKey = (iso: string | null) => (iso ? Date.parse(iso) : 0);
/** When a live session became live: started, opened, or put in its lobby. */
const liveSince = (item: SessionListItem) =>
  timeKey(item.startedAt ?? item.opensAt ?? item.createdAt);

/**
 * The sessions of each tab. Live now: the newest first. Upcoming: the soonest first. Past: the
 * latest ended first.
 */
export function groupSessions(items: SessionListItem[]): Record<SessionTab, SessionListItem[]> {
  const groups: Record<SessionTab, SessionListItem[]> = { live: [], upcoming: [], past: [] };
  for (const item of items) groups[sessionTabOf(item.state)].push(item);
  groups.live.sort((a, b) => liveSince(b) - liveSince(a));
  groups.upcoming.sort((a, b) => timeKey(a.opensAt) - timeKey(b.opensAt));
  groups.past.sort((a, b) => timeKey(b.endedAt ?? b.closesAt) - timeKey(a.endedAt ?? a.closesAt));
  return groups;
}

/** The line under the exam title in a LIVE NOW banner. */
export function bannerLine(
  item: SessionListItem,
  variant: 'sessions' | 'dashboard',
  now: Date,
): string {
  const code = item.joinCode ? formatJoinCode(item.joinCode) : SESSIONS.none;
  const parts = [
    variant === 'sessions' ? banner.code(code) : banner.joinCode(code),
    students.joined(item.joinedCount),
    students.submitted(item.submittedCount),
  ];
  if (variant === 'sessions') {
    if (item.startedAt && (item.state === 'running' || item.state === 'paused')) {
      parts.push(banner.started(timeOf(item.startedAt)));
    } else if (item.state === 'open' && item.closesAt) {
      parts.push(banner.openUntil(shortDateTime(item.closesAt, now)));
    }
  }
  return parts.join(banner.separator);
}
