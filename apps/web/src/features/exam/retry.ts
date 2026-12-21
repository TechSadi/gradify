import { ApiError, NetworkError } from '@/lib/api';

// Automatic retries of the student's reads. A class behind one address starts, ends and
// reconnects together, so each wait is partly random.

const BASE_DELAY_MS = 1_000;
const MAX_DELAY_MS = 30_000;

/** The same request may work later: no connection, too many requests, or a server problem. */
export const isTransient = (error: unknown) =>
  error instanceof NetworkError ||
  (error instanceof ApiError && (error.status === 429 || error.status >= 500));

/** How long to wait before retry number `retry` (from 0): longer each time, after Retry-After. */
export function retryDelayMs(
  retry: number,
  error: unknown,
  random: () => number = Math.random,
): number {
  const ceiling = Math.min(BASE_DELAY_MS * 2 ** retry, MAX_DELAY_MS);
  const jittered = ceiling / 2 + (random() * ceiling) / 2;
  const retryAfterSec = error instanceof ApiError ? (error.retryAfterSec ?? 0) : 0;
  return Math.round(retryAfterSec * 1_000 + jittered);
}
