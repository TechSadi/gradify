const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/**
 * A Date whose UTC fields are the wall-clock time of `date` in `timeZone`. Spreadsheet dates have
 * no zone and ExcelJS writes them from the UTC fields, so the sheet shows the teacher's time.
 * `timeZone` must be valid (exportQuerySchema checks it).
 */
export function toWallClock(date: Date, timeZone: string): Date {
  const parts: Record<string, number> = {};
  for (const { type, value } of formatterFor(timeZone).formatToParts(date)) {
    if (type !== 'literal') parts[type] = Number(value);
  }
  const field = (name: string) => parts[name] ?? 0;
  return new Date(
    Date.UTC(
      field('year'),
      field('month') - 1,
      field('day'),
      field('hour'),
      field('minute'),
      field('second'),
      date.getUTCMilliseconds(),
    ),
  );
}

/** "2026-12-20": the date of `date` in `timeZone`. */
export function dateIn(date: Date, timeZone: string): string {
  return toWallClock(date, timeZone).toISOString().slice(0, 10);
}
