import { describe, expect, it } from 'vitest';
import { ApiError, NetworkError } from '@/lib/api';
import { isTransient, retryDelayMs } from './retry';

const refusal = (status: number, retryAfterSec?: number) =>
  new ApiError(
    status === 429 ? 'RATE_LIMITED' : 'INTERNAL_ERROR',
    'msg',
    status,
    undefined,
    retryAfterSec,
  );

describe('isTransient', () => {
  it('is true for a lost connection, 429 and 5xx only', () => {
    expect(isTransient(new NetworkError())).toBe(true);
    expect(isTransient(refusal(429))).toBe(true);
    expect(isTransient(refusal(503))).toBe(true);
    expect(isTransient(new ApiError('NOT_FOUND', 'msg', 404))).toBe(false);
    expect(isTransient(new ApiError('EXAM_CLOSED', 'msg', 409))).toBe(false);
    expect(isTransient(new Error('bug'))).toBe(false);
  });
});

describe('retryDelayMs', () => {
  it('doubles up to 30 s, with half of it random', () => {
    const error = new NetworkError();
    expect([0, 1, 2, 3].map((n) => retryDelayMs(n, error, () => 1))).toEqual([
      1_000, 2_000, 4_000, 8_000,
    ]);
    expect(retryDelayMs(2, error, () => 0)).toBe(2_000);
    expect(retryDelayMs(50, error, () => 1)).toBe(30_000);
  });

  it('never comes back before Retry-After, and still spreads', () => {
    expect(retryDelayMs(0, refusal(429, 20), () => 0)).toBe(20_500);
    expect(retryDelayMs(0, refusal(429, 20), () => 1)).toBe(21_000);
  });
});
