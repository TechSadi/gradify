import {
  decodeOAuthState,
  encodeOAuthState,
  newOAuthState,
  oauthCookieOptions,
  pkceChallenge,
  sameSecret,
} from './oauthState';

const SECRET = /^[A-Za-z0-9_-]{43}$/;

describe('Google sign-in state', () => {
  it('makes a fresh state, verifier and nonce of 32 random bytes each', () => {
    const a = newOAuthState('/exams', true);
    const b = newOAuthState('/exams', true);
    expect(a).toEqual({
      state: expect.stringMatching(SECRET),
      verifier: expect.stringMatching(SECRET),
      nonce: expect.stringMatching(SECRET),
      next: '/exams',
      keep: true,
    });
    expect(new Set([a.state, a.verifier, a.nonce, b.state, b.verifier, b.nonce]).size).toBe(6);
  });

  it('builds the S256 challenge from RFC 7636, appendix B', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('reads back what it wrote', () => {
    const state = newOAuthState('/sessions?tab=past', false);
    const raw = encodeOAuthState(state);
    expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeOAuthState(raw)).toEqual(state);
  });

  it.each([
    ['nothing', undefined],
    ['a number', 42],
    ['an empty string', ''],
    ['not base64url JSON', 'not json at all!'],
    ['JSON that is not an object', Buffer.from('"hello"').toString('base64url')],
    ['an oversized value', 'a'.repeat(5000)],
  ])('refuses %s', (_label, raw) => {
    expect(decodeOAuthState(raw)).toBeNull();
  });

  it('refuses a value with a field changed, missing or added', () => {
    const state = newOAuthState('/dashboard', false);
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    expect(decodeOAuthState(encode({ ...state, state: 'short' }))).toBeNull();
    expect(decodeOAuthState(encode({ ...state, keep: 'yes' }))).toBeNull();
    expect(decodeOAuthState(encode({ ...state, nonce: undefined }))).toBeNull();
    expect(decodeOAuthState(encode({ ...state, admin: true }))).toBeNull();
  });

  it('compares secrets without leaking where they differ', () => {
    const { state } = newOAuthState('/dashboard', false);
    expect(sameSecret(state, state)).toBe(true);
    const lastChanged = state.slice(0, -1) + (state.endsWith('A') ? 'B' : 'A');
    expect(sameSecret(state, lastChanged)).toBe(false);
    expect(sameSecret(state, state.slice(1))).toBe(false);
    expect(sameSecret(state, '')).toBe(false);
  });

  it('keeps the cookie to the Google routes for ten minutes, out of reach of scripts', () => {
    expect(oauthCookieOptions(true)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/api/auth/google',
      maxAge: 600_000,
    });
    expect(oauthCookieOptions(false).secure).toBe(false);
  });
});
