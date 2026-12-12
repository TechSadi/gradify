import { REFRESH_COOKIE, SIGNED_IN_COOKIE } from '@gradify/shared';
import type { CookieOptions, Response } from 'express';
import type { IssuedRefreshToken } from './refresh';

const DAY_MS = 86_400_000;
const REFRESH_PATH = '/api/auth';

/**
 * Secure whenever the app is served over https, which env.ts requires in production.
 * Local http development leaves it off: WebKit drops Secure cookies on http://localhost.
 */
export function isSecureAppUrl(appUrl: string): boolean {
  return URL.parse(appUrl)?.protocol === 'https:';
}

const refresh = (secure: boolean): CookieOptions => ({
  httpOnly: true,
  secure,
  sameSite: 'lax',
  path: REFRESH_PATH,
});
// Readable by Next.js middleware; it grants nothing.
const signedIn = (secure: boolean): CookieOptions => ({ secure, sameSite: 'lax', path: '/' });

interface AuthCookieOptions {
  ttlDays: number;
  secure: boolean;
}

/** Persistent tokens get a 30-day cookie; others end with the browser session (12 h on the server). */
export function setAuthCookies(
  res: Response,
  token: IssuedRefreshToken,
  { ttlDays, secure }: AuthCookieOptions,
): void {
  const lifetime = token.persistent ? { maxAge: ttlDays * DAY_MS } : {};
  res.cookie(REFRESH_COOKIE, token.raw, { ...refresh(secure), ...lifetime });
  res.cookie(SIGNED_IN_COOKIE, '1', { ...signedIn(secure), ...lifetime });
}

export function clearAuthCookies(res: Response, secure: boolean): void {
  res.clearCookie(REFRESH_COOKIE, refresh(secure));
  res.clearCookie(SIGNED_IN_COOKIE, signedIn(secure));
}
