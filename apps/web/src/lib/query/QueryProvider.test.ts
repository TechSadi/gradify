import { describe, expect, it } from 'vitest';
import { ApiError, NetworkError } from '@/lib/apiErrors';
import { shouldRetry } from './QueryProvider';

describe('shouldRetry', () => {
  it('tries again twice when the API is unreachable or failing', () => {
    const tries = [0, 1, 2].map((failures) => shouldRetry(failures, new NetworkError()));
    expect(tries).toEqual([true, true, false]);
    expect(shouldRetry(0, new ApiError('INTERNAL_ERROR', 'msg', 500))).toBe(true);
  });

  it.each([401, 403, 404, 429])('accepts a %i answer', (status) => {
    expect(shouldRetry(0, new ApiError('NOT_FOUND', 'msg', status))).toBe(false);
  });
});
