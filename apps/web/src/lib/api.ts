import type { ErrorCode } from '@gradify/shared';
import type { ZodType } from 'zod';
import { IS_PRODUCTION } from '@/config';
import { ApiError, fetchOrThrow, toApiError } from './apiErrors';
import { clearSession, getSession, refreshSession } from './auth/session';

export { ApiError, NetworkError } from './apiErrors';

interface BaseApiOptions<T> {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** Sent as JSON. */
  body?: unknown;
  /** Checks the response in development and tests; production trusts the API. */
  schema?: ZodType<T>;
  signal?: AbortSignal;
  /** Lets the request finish after the page is gone, for autosaves. Bodies up to 64 kB. */
  keepalive?: boolean;
}

export type ApiOptions<T> = BaseApiOptions<T> &
  (
    | {
        /** false for the public endpoints (sign in, sign up, sign out): no token, no refresh. */
        auth?: boolean;
        token?: never;
      }
    | {
        auth?: false;
        /**
         * A student access token, sent as the Bearer token instead of the teacher's. Never
         * refreshed here: on TOKEN_EXPIRED the caller refreshes it (refreshStudentToken).
         */
        token: string;
      }
  );

/** Only these say the access token itself is the problem. */
const TOKEN_ERRORS: ErrorCode[] = ['TOKEN_EXPIRED', 'UNAUTHENTICATED'];
const isTokenError = (error: ApiError) => error.status === 401 && TOKEN_ERRORS.includes(error.code);

/**
 * Runs a request; if the access token is the problem, refreshes it once and runs the request
 * once more. A second token error signs the teacher out (docs/ARCHITECTURE.md, Web client).
 */
async function withRefresh<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt();
  } catch (error) {
    if (!(error instanceof ApiError) || !isTokenError(error)) throw error;
    if ((await refreshSession()) === 'signedOut') throw error;
  }
  try {
    return await attempt();
  } catch (error) {
    if (error instanceof ApiError && isTokenError(error)) clearSession();
    throw error;
  }
}

/** One fetch with the Bearer token, if any. A failed response becomes ApiError. */
async function request(path: string, init: RequestInit, token: string | null): Promise<Response> {
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetchOrThrow(path, { credentials: 'same-origin', ...init, headers });
  if (!res.ok) throw await toApiError(res);
  return res;
}

/**
 * fetch for /api as the signed-in teacher, for responses that aren't JSON (file downloads).
 * Resolves with an ok response; throws ApiError or NetworkError like api(), and refreshes an
 * expired token the same way.
 */
export function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return withRefresh(() => request(path, init, getSession().accessToken));
}

/**
 * The typed fetch wrapper for /api (same origin through the Next.js rewrite). Throws ApiError
 * or NetworkError. An expired token is refreshed once and the request retried once; a second
 * token error signs the teacher out (docs/ARCHITECTURE.md, Web client).
 */
export async function api<T = void>(path: string, options: ApiOptions<T> = {}): Promise<T> {
  // Widened on purpose: the types already forbid this pair; the check covers untyped callers.
  const { auth: authOption, token } = options as { auth?: boolean; token?: string };
  if (token !== undefined && authOption === true) {
    throw new Error('api(): a student token cannot be combined with auth: true.');
  }
  // A student token replaces the teacher session, so the teacher refresh never applies.
  const auth = token === undefined && authOption !== false;
  return auth ? withRefresh(() => send(path, options)) : send(path, options);
}

async function send<T>(
  path: string,
  {
    method = 'GET',
    body,
    schema,
    auth = true,
    token: studentToken,
    signal,
    keepalive,
  }: ApiOptions<T>,
): Promise<T> {
  const headers = new Headers({ Accept: 'application/json' });
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  // Read on every attempt, so a retry after a refresh sends the new token.
  const token = studentToken ?? (auth ? getSession().accessToken : null);

  const res = await request(
    path,
    {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
      ...(keepalive ? { keepalive } : {}),
    },
    token,
  );
  if (res.status === 204) return undefined as T;

  const data: unknown = await res.json();
  return (schema && !IS_PRODUCTION ? schema.parse(data) : data) as T;
}
