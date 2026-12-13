import { describe, expect, it } from 'vitest';
import { nextMonthStart, timeAgo } from './dates';

const NOW = new Date('2026-12-09T18:00:00Z');

describe('timeAgo', () => {
  it.each([
    ['2026-12-09T09:00:00Z', 'today'],
    ['2026-12-08T17:00:00Z', '1 day ago'],
    ['2026-11-20T18:00:00Z', '19 days ago'],
    ['2026-09-01T10:00:00Z', '3 months ago'],
    ['2024-12-01T10:00:00Z', '2 years ago'],
  ])('%s is %s', (iso, expected) => {
    expect(timeAgo(iso, NOW)).toBe(expected);
  });
});

describe('nextMonthStart', () => {
  it('is the 1st of next month, across the new year', () => {
    expect(nextMonthStart(new Date(2026, 11, 9))).toBe('1 January');
    expect(nextMonthStart(new Date(2026, 2, 31))).toBe('1 April');
  });
});
