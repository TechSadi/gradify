import { expect, it } from 'vitest';
import { formatClock } from './clock';

it.each([
  [0, '0:00'],
  [48, '0:48'],
  [684, '11:24'],
  [3_599, '59:59'],
  [5_400, '1:30:00'],
  [28_800, '8:00:00'],
])('formats %i seconds as %s', (seconds, text) => {
  expect(formatClock(seconds)).toBe(text);
});
