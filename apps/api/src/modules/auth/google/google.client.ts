import { emailSchema } from '@gradify/shared';
import { Inject, Injectable } from '@nestjs/common';
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose';
import { z } from 'zod';
import { ENV, type Env } from '../../../config/env';
import { sameSecret } from './oauthState';

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
/** Google uses both spellings (https://developers.google.com/identity/openid-connect). */
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const CALLBACK_PATH = '/api/auth/google/callback';
const EXCHANGE_TIMEOUT_MS = 10_000;
const JWKS_TIMEOUT_MS = 5_000;
const CLOCK_TOLERANCE_SEC = 30;

/** Injection token for Google's signing keys. Tests give a local key set. */
export const GOOGLE_JWKS = Symbol('GOOGLE_JWKS');

/**
 * Google's public keys, fetched on the first check and cached by jose (refetched only for a key
 * id it hasn't seen), so nothing runs while nobody signs in.
 */
export const googleJwksProvider = {
  provide: GOOGLE_JWKS,
  useFactory: (): JWTVerifyGetKey =>
    createRemoteJWKSet(new URL(CERTS_URL), { timeoutDuration: JWKS_TIMEOUT_MS }),
};

/** The Google account behind a verified ID token. */
export interface GoogleIdentity {
  sub: string;
  /** Verified by Google, in lower case. */
  email: string;
  name: string | null;
}

/** Any reason a Google sign-in can't finish. The callback turns it into /signin?error=google. */
export class GoogleSignInError extends Error {
  constructor(
    readonly reason: string,
    options?: ErrorOptions,
  ) {
    super(`Google sign-in failed: ${reason}`, options);
    this.name = 'GoogleSignInError';
  }
}

const claimsSchema = z.object({
  sub: z.string().min(1).max(255),
  email: emailSchema,
  email_verified: z.literal(true),
  nonce: z.string(),
  name: z.string().optional(),
});

const tokenResponseSchema = z.object({ id_token: z.string().min(1) });

type GoogleEnv = Pick<Env, 'APP_URL' | 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET'>;

/** The two calls to Google: swap the code for an ID token, and check that token. */
@Injectable()
export class GoogleClient {
  readonly redirectUri: string;

  constructor(
    @Inject(ENV) private readonly env: GoogleEnv,
    @Inject(GOOGLE_JWKS) private readonly keys: JWTVerifyGetKey,
  ) {
    this.redirectUri = new URL(CALLBACK_PATH, env.APP_URL).toString();
  }

  /** Google sign-in is off until both variables are set (env.ts requires both or neither). */
  get configured(): boolean {
    return Boolean(this.env.GOOGLE_CLIENT_ID && this.env.GOOGLE_CLIENT_SECRET);
  }

  authorizationUrl({
    state,
    nonce,
    challenge,
  }: {
    state: string;
    nonce: string;
    challenge: string;
  }): string {
    const url = new URL(AUTHORIZE_URL);
    url.search = new URLSearchParams({
      client_id: this.clientId(),
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    return url.toString();
  }

  /** Redeems the authorization code with the PKCE verifier; returns the raw ID token. */
  async exchangeCode(code: string, verifier: string): Promise<string> {
    let res: Response;
    try {
      res = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          code_verifier: verifier,
          client_id: this.clientId(),
          client_secret: this.env.GOOGLE_CLIENT_SECRET ?? '',
          redirect_uri: this.redirectUri,
        }),
        signal: AbortSignal.timeout(EXCHANGE_TIMEOUT_MS),
      });
    } catch (error) {
      throw new GoogleSignInError('token_endpoint_unreachable', { cause: error });
    }
    if (!res.ok) throw new GoogleSignInError(`token_endpoint_${res.status}`);
    const body = tokenResponseSchema.safeParse(await res.json().catch(() => null));
    if (!body.success) throw new GoogleSignInError('token_response_invalid');
    return body.data.id_token;
  }

  /** Checks signature (RS256 only), `iss`, `aud`, `exp`, `nonce` and `email_verified`. */
  async verifyIdToken(idToken: string, nonce: string): Promise<GoogleIdentity> {
    let payload: unknown;
    try {
      ({ payload } = await jwtVerify(idToken, this.keys, {
        algorithms: ['RS256'],
        issuer: ISSUERS,
        audience: this.clientId(),
        clockTolerance: CLOCK_TOLERANCE_SEC,
        requiredClaims: ['exp', 'iat', 'sub'],
      }));
    } catch (error) {
      throw new GoogleSignInError('id_token_invalid', { cause: error });
    }
    const claims = claimsSchema.safeParse(payload);
    if (!claims.success) throw new GoogleSignInError('id_token_claims_invalid');
    if (!sameSecret(claims.data.nonce, nonce)) throw new GoogleSignInError('nonce_mismatch');
    return { sub: claims.data.sub, email: claims.data.email, name: claims.data.name ?? null };
  }

  private clientId(): string {
    if (!this.env.GOOGLE_CLIENT_ID) throw new GoogleSignInError('not_configured');
    return this.env.GOOGLE_CLIENT_ID;
  }
}
