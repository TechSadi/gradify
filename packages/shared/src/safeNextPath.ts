/** Where a teacher lands when there is no (valid) `next`. */
export const DEFAULT_NEXT_PATH = '/dashboard';

const MAX_NEXT_PATH_LENGTH = 2048;
// eslint-disable-next-line no-control-regex -- control characters are exactly what is refused
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/**
 * Makes a `next=` value safe to redirect to: a path on this site only. Anything that could
 * leave the site (`//host`, `/\host`, `https:`, `javascript:`) or hide such a trick behind
 * control characters becomes the fallback (docs/SECURITY.md, open redirects).
 */
export function safeNextPath(
  value: string | null | undefined,
  fallback: string = DEFAULT_NEXT_PATH,
): string {
  if (!value || value.length > MAX_NEXT_PATH_LENGTH) return fallback;
  if (!value.startsWith('/') || value.startsWith('//')) return fallback;
  if (value.includes('\\') || CONTROL_CHARACTERS.test(value)) return fallback;
  return value;
}
