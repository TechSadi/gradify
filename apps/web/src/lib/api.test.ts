// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { errorResponse as error, jsonResponse as json, USER } from '@/test/fixtures';
import { api, ApiError, NetworkError } from './api';
import { clearSession, getSession, setSession } from './auth/session';

const fetchMock = vi.fn<typeof fetch>();
const headersOf = (call: number) => new Headers(fetchMock.mock.calls[call]?.[1]?.headers);
const urlOf = (call: number) => fetchMock.mock.calls[call]?.[0];

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  setSession({ accessToken: 'old-token', user: USER });
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  clearSession();
});

describe('api', () => {
  it('sends JSON with the access token and returns the body', async () => {
    fetchMock.mockResolvedValue(json(200, { ok: 1 }));

    await expect(api('/api/things', { method: 'POST', body: { a: 1 } })).resolves.toEqual({
      ok: 1,
    });

    const init = fetchMock.mock.calls[0]?.[1];
    expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin', body: '{"a":1}' });
    expect(headersOf(0).get('Authorization')).toBe('Bearer old-token');
    expect(headersOf(0).get('Content-Type')).toBe('application/json');
  });

  it('can outlive the page', async () => {
    fetchMock.mockResolvedValue(json(200, {}));
    await api('/api/things', { method: 'PATCH', body: {}, keepalive: true });
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ keepalive: true });
  });

  it('sends no token when auth is false', async () => {
    fetchMock.mockResolvedValue(json(200, {}));
    await api('/api/auth/signin', { method: 'POST', body: {}, auth: false });
    expect(headersOf(0).has('Authorization')).toBe(false);
  });

  it('sends a student token instead of the teacher session when given one', async () => {
    fetchMock.mockResolvedValue(json(200, {}));
    await api('/api/student/attempt', { token: 'student-token' });
    expect(headersOf(0).get('Authorization')).toBe('Bearer student-token');
  });

  it('never refreshes the teacher session for a request with a student token', async () => {
    fetchMock.mockResolvedValue(error(401, 'TOKEN_EXPIRED'));

    await expect(api('/api/student/attempt', { token: 'student-token' })).rejects.toMatchObject({
      code: 'TOKEN_EXPIRED',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getSession().accessToken).toBe('old-token');
  });

  it('refuses a student token combined with auth: true', async () => {
    // @ts-expect-error The types forbid this; the check covers untyped callers.
    await expect(api('/api/x', { auth: true, token: 'student-token' })).rejects.toThrow(/token/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns undefined for 204', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(api('/api/auth/signout', { method: 'POST', auth: false })).resolves.toBe(
      undefined,
    );
  });

  it('turns an error body into an ApiError with code, message, status and details', async () => {
    const details = [{ path: 'email', message: 'Enter a valid email address.' }];
    fetchMock.mockResolvedValue(error(400, 'VALIDATION_ERROR', 'Check it', details));

    const failure = await api('/api/x').catch((caught: unknown) => caught);

    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Check it',
      status: 400,
      details,
    });
  });

  it('keeps Retry-After, in seconds, when a request is refused', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Wait' } }), {
        status: 429,
        headers: { 'Retry-After': '42' },
      }),
    );

    await expect(api('/api/x')).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfterSec: 42 });
  });

  it('has no retry time when the header is missing or not a number', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Wait' } }), {
        status: 429,
        headers: { 'Retry-After': 'soon' },
      }),
    );

    await expect(api('/api/x')).rejects.toMatchObject({ retryAfterSec: undefined });
  });

  it('falls back to INTERNAL_ERROR when the error body is not ours', async () => {
    fetchMock.mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 502 }));
    await expect(api('/api/x')).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      status: 502,
    });
  });

  it('throws a NetworkError when fetch fails', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(api('/api/x')).rejects.toBeInstanceOf(NetworkError);
  });

  it('refreshes once on an expired token and retries with the new token', async () => {
    fetchMock
      .mockResolvedValueOnce(error(401, 'TOKEN_EXPIRED'))
      .mockResolvedValueOnce(json(200, { accessToken: 'new-token', user: USER }))
      .mockResolvedValueOnce(json(200, { ok: true }));

    await expect(api('/api/things')).resolves.toEqual({ ok: true });

    expect(urlOf(1)).toBe('/api/auth/refresh');
    expect(headersOf(2).get('Authorization')).toBe('Bearer new-token');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('signs out when the retry gets a 401 again', async () => {
    fetchMock
      .mockResolvedValueOnce(error(401, 'UNAUTHENTICATED'))
      .mockResolvedValueOnce(json(200, { accessToken: 'new-token', user: USER }))
      .mockResolvedValueOnce(error(401, 'UNAUTHENTICATED'));

    await expect(api('/api/things')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(getSession().user).toBeNull();
  });

  it('gives up without retrying when the refresh itself is refused', async () => {
    fetchMock
      .mockResolvedValueOnce(error(401, 'TOKEN_EXPIRED'))
      .mockResolvedValueOnce(error(401, 'UNAUTHENTICATED'));

    await expect(api('/api/things')).rejects.toMatchObject({ code: 'TOKEN_EXPIRED' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getSession().user).toBeNull();
  });

  it('never refreshes for a 401 that is about the request, such as a wrong password', async () => {
    fetchMock.mockResolvedValue(error(401, 'INVALID_CREDENTIALS'));

    await expect(api('/api/auth/password/change', { method: 'POST' })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getSession().user).not.toBeNull();
  });

  it('never refreshes for public requests', async () => {
    fetchMock.mockResolvedValue(error(401, 'UNAUTHENTICATED'));

    await expect(api('/api/auth/signout', { method: 'POST', auth: false })).rejects.toBeInstanceOf(
      ApiError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('validates the response with the schema outside production', async () => {
    fetchMock.mockResolvedValue(json(200, { count: 'three' }));
    await expect(api('/api/x', { schema: z.object({ count: z.number() }) })).rejects.toThrow();
  });
});
