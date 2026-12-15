import { PROXY_SECRET_HEADER } from '@gradify/shared';

/**
 * Fields that never leave the process in logs or error reports (docs/SECURITY.md, Privacy).
 * Matched by exact name; the logger and Sentry both use this list.
 */
export const REDACTED_FIELDS = [
  'Authorization',
  'authorization',
  'Cookie',
  'cookie',
  'Set-Cookie',
  'set-cookie',
  PROXY_SECRET_HEADER,
  'password',
  'currentPassword',
  'newPassword',
  'token',
  'accessToken',
  'refreshToken',
  'code',
  'response', // student answers
] as const;

export const CENSOR = '[redacted]';

const FIELDS = new Set<string>(REDACTED_FIELDS);
// Deep enough for any event we build; deeper values are cut, not walked.
const MAX_DEPTH = 8;

/** A copy with every redacted field replaced, at any depth. */
export function redactDeep<T>(value: T, depth = 0): T {
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) return CENSOR as T;
  if (Array.isArray(value)) return value.map((item: unknown) => redactDeep(item, depth + 1)) as T;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      FIELDS.has(key) ? CENSOR : redactDeep(item, depth + 1),
    ]),
  ) as T;
}

/** A URL without its query string and fragment, which can carry tokens. */
export function stripQueryAndFragment(url: string): string {
  return url.split(/[?#]/, 1)[0] ?? '';
}
