import { REFRESH_COOKIE, SIGNED_IN_COOKIE } from '@gradify/shared';
import type { CookieOptions, Response } from 'express';
import type { IssuedRefreshToken } from './refresh';

const DAY_MS = 86_400_000;
const REFRESH_PATH = '/api/auth';

// Secure even locally: browsers allow it on http://localhost.
const REFRESH: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: REFRESH_PATH,
};
// Readable by Next.js middleware; it grants nothing.
const SIGNED_IN: CookieOptions = { secure: true, sameSite: 'lax', path: '/' };

/** Persistent tokens get a 30-day cookie; others end with the browser session (12 h on the server). */
export function setAuthCookies(res: Response, token: IssuedRefreshToken, ttlDays: number): void {
  const lifetime = token.persistent ? { maxAge: ttlDays * DAY_MS } : {};
  res.cookie(REFRESH_COOKIE, token.raw, { ...REFRESH, ...lifetime });
  res.cookie(SIGNED_IN_COOKIE, '1', { ...SIGNED_IN, ...lifetime });
}

export function clearAuthCookies(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, REFRESH);
  res.clearCookie(SIGNED_IN_COOKIE, SIGNED_IN);
}
