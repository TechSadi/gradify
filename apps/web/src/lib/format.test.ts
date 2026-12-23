import { describe, expect, it } from 'vitest';
import {
  formatAgo,
  formatCount,
  formatDateTime,
  formatDay,
  formatDayLabel,
  formatRetryIn,
  formatTime,
  formatUpcomingDay,
} from './format';

// Wednesday, local time.
const NOW = new Date(2026, 11, 9, 19, 5);
const at = (year: number, month: number, day: number, hour = 0, minute = 0) =>
  new Date(year, month - 1, day, hour, minute).toISOString();

describe('formatDay', () => {
  it.each([
    [at(2026, 12, 2), '2 Dec'],
    [at(2025, 12, 2), '2 Dec 2025'],
  ])('writes %s as %s', (iso, expected) => expect(formatDay(iso, NOW)).toBe(expected));
});

describe('formatDateTime', () => {
  it.each([
    [at(2026, 12, 9, 14), 'Today, 14:00'],
    [at(2026, 12, 9, 0, 5), 'Today, 00:05'],
    [at(2026, 12, 11, 9), 'Fri 11 Dec, 09:00'],
    [at(2027, 1, 4, 10, 30), 'Mon 4 Jan 2027, 10:30'],
  ])('writes %s as %s', (iso, expected) => expect(formatDateTime(iso, NOW)).toBe(expected));
});

describe('formatDayLabel', () => {
  it.each([
    [at(2026, 12, 9, 14), 'Today'],
    [at(2026, 12, 11, 9), 'Fri 11 Dec'],
    [at(2026, 12, 2, 9), 'Wed 2 Dec'],
    [at(2027, 1, 4, 10, 30), 'Mon 4 Jan 2027'],
  ])('writes %s as %s', (iso, expected) => expect(formatDayLabel(iso, NOW)).toBe(expected));
});

describe('formatUpcomingDay', () => {
  it.each([
    [at(2026, 12, 9, 23), 'today'],
    [at(2026, 12, 11, 9), 'Fri'],
    [at(2026, 12, 15, 9), 'Tue'],
    // The same weekday next week would be read as today.
    [at(2026, 12, 16, 9), '16 Dec'],
  ])('writes %s as %s', (iso, expected) => expect(formatUpcomingDay(iso, NOW)).toBe(expected));
});

describe('formatAgo', () => {
  const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
  it.each([
    // A server clock slightly ahead.
    [ago(-1), 'just now'],
    [ago(0.5), 'just now'],
    [ago(5), '5 min ago'],
    [ago(125), '2 h ago'],
    [ago(24 * 60), '1 day ago'],
    [ago(3 * 24 * 60), '3 days ago'],
    [at(2026, 11, 28), '28 Nov'],
  ])('writes %s as %s', (iso, expected) => expect(formatAgo(iso, NOW)).toBe(expected));
});

describe('formatCount', () => {
  it.each([
    [0, '0 questions'],
    [1, '1 question'],
    [1200, '1,200 questions'],
  ])('writes %i as %s', (count, expected) => expect(formatCount(count, 'question')).toBe(expected));
});

describe('formatRetryIn', () => {
  it.each([
    [1, 'Try again in 1 second.'],
    [30, 'Try again in 30 seconds.'],
    [60, 'Try again in 1 minute.'],
    [61, 'Try again in 2 minutes.'],
    [2_520, 'Try again in 42 minutes.'],
  ])('writes %i seconds as %s', (seconds, expected) =>
    expect(formatRetryIn(seconds)).toBe(expected),
  );
});

describe('formatTime', () => {
  it.each([
    [new Date(2026, 11, 9, 14, 7).getTime(), '14:07'],
    [new Date(2026, 11, 9, 0, 5).getTime(), '00:05'],
  ])('writes %s as %s', (ms, expected) => expect(formatTime(ms)).toBe(expected));
});
