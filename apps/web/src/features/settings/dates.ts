const DAY_MS = 86_400_000;
const AGO = new Intl.RelativeTimeFormat('en', { numeric: 'always' });
const DAY_MONTH = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' });

/** "today", "5 days ago", "3 months ago", "2 years ago". */
export function timeAgo(iso: string, now: Date): string {
  const days = Math.floor((now.getTime() - Date.parse(iso)) / DAY_MS);
  if (days < 1) return 'today';
  if (days < 30) return AGO.format(-days, 'day');
  if (days < 365) return AGO.format(-Math.floor(days / 30), 'month');
  return AGO.format(-Math.floor(days / 365), 'year');
}

/** Monthly usage starts again on the 1st: "1 January". */
export function nextMonthStart(now: Date): string {
  return DAY_MONTH.format(new Date(now.getFullYear(), now.getMonth() + 1, 1));
}
