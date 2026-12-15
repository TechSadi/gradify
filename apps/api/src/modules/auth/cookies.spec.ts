import type { Response } from 'express';
import { clearAuthCookies, isSecureAppUrl, setAuthCookies } from './cookies';

const TOKEN = { raw: 'r'.repeat(43), persistent: false };

function fakeResponse() {
  const cookie = jest.fn();
  const clearCookie = jest.fn();
  return { res: { cookie, clearCookie } as unknown as Response, cookie, clearCookie };
}

describe('auth cookies', () => {
  describe('isSecureAppUrl', () => {
    it('is true for an https app (production must use https, see env.ts)', () => {
      expect(isSecureAppUrl('https://gradify.example')).toBe(true);
    });

    it('is false for plain http, so WebKit keeps the cookies on http://localhost', () => {
      expect(isSecureAppUrl('http://localhost:3000')).toBe(false);
    });
  });

  it('marks both cookies Secure on https', () => {
    const { res, cookie } = fakeResponse();
    setAuthCookies(res, TOKEN, { ttlDays: 30, secure: true });

    expect(cookie).toHaveBeenCalledWith('gr_refresh', TOKEN.raw, {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/api/auth',
    });
    expect(cookie).toHaveBeenCalledWith('gr_si', '1', {
      secure: true,
      sameSite: 'lax',
      path: '/',
    });
  });

  it('leaves Secure off on http and keeps everything else', () => {
    const { res, cookie } = fakeResponse();
    setAuthCookies(res, { ...TOKEN, persistent: true }, { ttlDays: 30, secure: false });

    const maxAge = 30 * 86_400_000;
    expect(cookie).toHaveBeenCalledWith('gr_refresh', TOKEN.raw, {
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/api/auth',
      maxAge,
    });
    expect(cookie).toHaveBeenCalledWith('gr_si', '1', {
      secure: false,
      sameSite: 'lax',
      path: '/',
      maxAge,
    });
  });

  it.each([true, false])('clears both cookies with the same attributes (secure: %s)', (secure) => {
    const { res, clearCookie } = fakeResponse();
    clearAuthCookies(res, secure);

    expect(clearCookie).toHaveBeenCalledWith('gr_refresh', {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/api/auth',
    });
    expect(clearCookie).toHaveBeenCalledWith('gr_si', { secure, sameSite: 'lax', path: '/' });
  });
});
