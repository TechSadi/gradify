import type { ErrorCode } from '@gradify/shared';
import type { ZodType } from 'zod';
import { IS_PRODUCTION } from '@/config';
import { ApiError, fetchOrThrow, toApiError } from './apiErrors';
import { clearSession, getSession, refreshSession } from './auth/session';

export { ApiError, NetworkError } from './apiErrors';

export interface ApiOptions<T> {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** Sent as JSON. */
  body?: unknown;
  /** Checks the response in development and tests; production trusts the API. */
  schema?: ZodType<T>;
  /** false for the public endpoints (sign in, sign up, sign out): no token, no refresh. */
  auth?: boolean;
  signal?: AbortSignal;
  /** Lets the request finish after the page is gone, for autosaves. Bodies up to 64 kB. */
  keepalive?: boolean;
}

/** Only these say the access token itself is the problem. */
const TOKEN_ERRORS: ErrorCode[] = ['TOKEN_EXPIRED', 'UNAUTHENTICATED'];
const isTokenError = (error: ApiError) => error.status === 401 && TOKEN_ERRORS.includes(error.code);

/**
 * The typed fetch wrapper for /api (same origin through the Next.js rewrite). Throws ApiError
 * or NetworkError. An expired token is refreshed once and the request retried once; a second
 * token error signs the teacher out (docs/ARCHITECTURE.md, Web client).
 */
export async function api<T = void>(path: string, options: ApiOptions<T> = {}): Promise<T> {
  const { auth = true } = options;
  try {
    return await send(path, options);
  } catch (error) {
    if (!auth || !(error instanceof ApiError) || !isTokenError(error)) throw error;
    if ((await refreshSession()) === 'signedOut') throw error;
  }
  try {
    return await send(path, options);
  } catch (error) {
    if (error instanceof ApiError && isTokenError(error)) clearSession();
    throw error;
  }
}

async function send<T>(
  path: string,
  { method = 'GET', body, schema, auth = true, signal, keepalive }: ApiOptions<T>,
): Promise<T> {
  const headers = new Headers({ Accept: 'application/json' });
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  const token = auth ? getSession().accessToken : null;
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const res = await fetchOrThrow(path, {
    method,
    headers,
    credentials: 'same-origin',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(signal ? { signal } : {}),
    ...(keepalive ? { keepalive } : {}),
  });
  if (!res.ok) throw await toApiError(res);
  if (res.status === 204) return undefined as T;

  const data: unknown = await res.json();
  return (schema && !IS_PRODUCTION ? schema.parse(data) : data) as T;
}
