// Dates and times in the teacher's own time zone, as the mockups write them.

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', options);
const WEEKDAY = part({ weekday: 'short' });
const DAY_MONTH = part({ day: 'numeric', month: 'short' });
const DAY_MONTH_YEAR = part({ day: 'numeric', month: 'short', year: 'numeric' });
const TIME = part({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** Calendar days from `now` to `date`: 0 today, 1 tomorrow. Rounds over clock changes. */
const daysUntil = (date: Date, now: Date) =>
  Math.round((midnight(date).getTime() - midnight(now).getTime()) / DAY_MS);

/** "2 Dec", or "2 Dec 2025" in another year. */
export function formatDay(iso: string, now: Date): string {
  const date = new Date(iso);
  return (date.getFullYear() === now.getFullYear() ? DAY_MONTH : DAY_MONTH_YEAR).format(date);
}

/** "Today" or "Fri 12 Dec". */
export function formatDayLabel(iso: string, now: Date): string {
  const date = new Date(iso);
  return daysUntil(date, now) === 0 ? 'Today' : `${WEEKDAY.format(date)} ${formatDay(iso, now)}`;
}

/** "Today, 14:00" or "Fri 12 Dec, 09:00". */
export function formatDateTime(iso: string, now: Date): string {
  return `${formatDayLabel(iso, now)}, ${TIME.format(new Date(iso))}`;
}

/** "14:07": a time today, such as when a student joined. */
export const formatTime = (ms: number) => TIME.format(ms);

/** A day to come, as short as it can be without doubt: "today", "Fri" within a week, "2 Jan". */
export function formatUpcomingDay(iso: string, now: Date): string {
  const date = new Date(iso);
  const days = daysUntil(date, now);
  if (days === 0) return 'today';
  return days > 0 && days < 7 ? WEEKDAY.format(date) : formatDay(iso, now);
}

/** "just now", "5 min ago", "2 h ago", "3 days ago", then the date. */
export function formatAgo(iso: string, now: Date): string {
  const elapsed = now.getTime() - Date.parse(iso);
  if (elapsed < MINUTE_MS) return 'just now';
  if (elapsed < HOUR_MS) return `${Math.floor(elapsed / MINUTE_MS)} min ago`;
  if (elapsed < DAY_MS) return `${Math.floor(elapsed / HOUR_MS)} h ago`;
  const days = Math.floor(elapsed / DAY_MS);
  if (days < 7) return days === 1 ? '1 day ago' : `${days} days ago`;
  return formatDay(iso, now);
}

/** "1 question", "15 questions", "1,200 attempts". */
export const formatCount = (count: number, noun: string) =>
  `${count.toLocaleString('en')} ${noun}${count === 1 ? '' : 's'}`;

/** When to try again after a 429's Retry-After: seconds under a minute, else whole minutes up. */
export const formatRetryIn = (seconds: number) =>
  seconds < 60
    ? `Try again in ${formatCount(seconds, 'second')}.`
    : `Try again in ${formatCount(Math.ceil(seconds / 60), 'minute')}.`;
