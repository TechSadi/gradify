import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { GOOGLE_OAUTH_TTL_MIN } from '@gradify/shared';
import type { CookieOptions } from 'express';
import { z } from 'zod';

/** What the browser keeps, in the `gr_oauth` cookie, between leaving for Google and coming back. */
export interface OAuthState {
  /** Ties Google's answer to this browser (CSRF). */
  state: string;
  /** PKCE: only the holder of the verifier can redeem the code. */
  verifier: string;
  /** Ties the ID token to this sign-in. */
  nonce: string;
  /** Where to land afterwards, already passed through safeNextPath. */
  next: string;
  /** "Keep me signed in on this device". */
  keep: boolean;
  /**
   * Set when a signed-in teacher links Google from Settings: the account to link. The callback
   * also checks this browser's refresh cookie belongs to it, since the cookie can be forged.
   */
  linkUserId?: string;
}

const SECRET_BYTES = 32;
const MAX_NEXT_LENGTH = 2048;
const MAX_COOKIE_LENGTH = 4096;
const OAUTH_PATH = '/api/auth/google';

const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const stateSchema = z.strictObject({
  state: secret,
  verifier: secret,
  nonce: secret,
  next: z.string().max(MAX_NEXT_LENGTH),
  keep: z.boolean(),
  linkUserId: z.uuid().optional(),
});

const newSecret = () => randomBytes(SECRET_BYTES).toString('base64url');

export function newOAuthState(next: string, keep: boolean, linkUserId?: string): OAuthState {
  const state: OAuthState = {
    state: newSecret(),
    verifier: newSecret(),
    nonce: newSecret(),
    next,
    keep,
  };
  if (linkUserId) state.linkUserId = linkUserId;
  return state;
}

/** RFC 7636 S256: base64url(SHA-256(verifier)). */
export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

export function encodeOAuthState(state: OAuthState): string {
  return Buffer.from(JSON.stringify(state)).toString('base64url');
}

/** The cookie's value, or null when it is missing, too long or not exactly what we wrote. */
export function decodeOAuthState(raw: unknown): OAuthState | null {
  if (typeof raw !== 'string' || !raw || raw.length > MAX_COOKIE_LENGTH) return null;
  try {
    const result = stateSchema.safeParse(JSON.parse(Buffer.from(raw, 'base64url').toString()));
    if (!result.success) return null;
    const { linkUserId, ...state } = result.data;
    return linkUserId === undefined ? state : { ...state, linkUserId };
  } catch {
    return null;
  }
}

/** Constant-time comparison, so response times say nothing about how much of a guess matched. */
export function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Sent only to the Google routes. SameSite=Lax still sends it on the top-level redirect back
 * from accounts.google.com.
 */
export function oauthCookieOptions(secure: boolean): CookieOptions {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: OAUTH_PATH,
    maxAge: GOOGLE_OAUTH_TTL_MIN * 60_000,
  };
}
