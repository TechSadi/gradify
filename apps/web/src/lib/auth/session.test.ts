// @vitest-environment jsdom
import type { AuthResponse } from '@gradify/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkError } from '@/lib/apiErrors';
import { jsonResponse as json, USER } from '@/test/fixtures';
import {
  clearSession,
  getSession,
  hasSignedInHint,
  refreshSession,
  setSession,
  subscribe,
  updateUser,
} from './session';

const AUTH: AuthResponse = { accessToken: 'access-1', user: USER };

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  document.cookie = 'gr_si=1; Path=/';
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  clearSession();
});

describe('session store', () => {
  it('starts empty and notifies subscribers of changes', () => {
    const listener = vi.fn();
    const unsubscribe = subscribe(listener);
    expect(getSession()).toEqual({ accessToken: null, user: null });

    setSession(AUTH);
    expect(getSession()).toEqual({ accessToken: 'access-1', user: USER });
    clearSession();
    expect(getSession()).toEqual({ accessToken: null, user: null });
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('updates the user and keeps the token, such as after verifying the email', () => {
    setSession({ ...AUTH, user: { ...USER, emailVerified: false } });

    updateUser(USER);

    expect(getSession()).toEqual({ accessToken: 'access-1', user: USER });
  });

  it('does not sign anyone in when nobody is signed in', () => {
    updateUser(USER);

    expect(getSession()).toEqual({ accessToken: null, user: null });
  });

  it('reads the signed-in hint cookie and expires it on clear', () => {
    expect(hasSignedInHint()).toBe(true);
    clearSession();
    expect(hasSignedInHint()).toBe(false);
  });

  it('forgets whose theme this browser applied, so the next sign-in applies theirs', () => {
    localStorage.setItem('gr-theme-user', USER.id);
    clearSession();
    expect(localStorage.getItem('gr-theme-user')).toBeNull();
  });
});

describe('refreshSession', () => {
  it('posts once for concurrent callers (single flight) and stores the result', async () => {
    fetchMock.mockResolvedValue(json(200, AUTH));

    const results = await Promise.all([refreshSession(), refreshSession(), refreshSession()]);

    expect(results).toEqual(['signedIn', 'signedIn', 'signedIn']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/refresh',
      expect.objectContaining({ method: 'POST', credentials: 'same-origin' }),
    );
    expect(getSession().accessToken).toBe('access-1');
  });

  it('starts a new request once the previous one has finished', async () => {
    fetchMock.mockResolvedValueOnce(json(200, AUTH));
    fetchMock.mockResolvedValueOnce(json(200, { ...AUTH, accessToken: 'access-2' }));

    await refreshSession();
    await refreshSession();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getSession().accessToken).toBe('access-2');
  });

  it('signs out on a 401 and clears the hint', async () => {
    setSession(AUTH);
    fetchMock.mockResolvedValue(
      json(401, { error: { code: 'REFRESH_TOKEN_REUSED', message: 'For your security…' } }),
    );

    await expect(refreshSession()).resolves.toBe('signedOut');
    expect(getSession()).toEqual({ accessToken: null, user: null });
    expect(hasSignedInHint()).toBe(false);
  });

  it('throws a NetworkError when the API cannot be reached, keeping the hint', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(refreshSession()).rejects.toBeInstanceOf(NetworkError);
    expect(hasSignedInHint()).toBe(true);
  });
});
