import { describe, expect, it } from 'vitest';
import {
  authResponseSchema,
  deleteAccountSchema,
  googleLinkResponseSchema,
  updateUserSchema,
  userSchema,
  verifyEmailResponseSchema,
} from './user';

const user = {
  id: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b',
  email: 'a.ndiaye@example.edu',
  emailVerified: true,
  name: 'Dr. Aminata Ndiaye',
  displayTitle: 'Lecturer',
  school: null,
  avatarUrl: null,
  plan: 'free',
  theme: 'system',
  notifyResultsReady: true,
  notifyImportFinished: true,
  notifyUsage80: true,
  hasPassword: true,
  passwordChangedAt: '2026-09-01T10:00:00.000Z',
  googleLinked: false,
  googleEmail: null,
};

describe('userSchema', () => {
  it('accepts the fields the web app needs', () => {
    expect(userSchema.parse(user)).toEqual(user);
  });

  it('accepts a linked Google account and an account without a password', () => {
    const google = {
      ...user,
      hasPassword: false,
      passwordChangedAt: null,
      googleLinked: true,
      googleEmail: 'aminata@gmail.com',
    };
    expect(userSchema.parse(google)).toEqual(google);
  });

  it('needs an ISO time for passwordChangedAt', () => {
    expect(userSchema.safeParse({ ...user, passwordChangedAt: 'last week' }).success).toBe(false);
  });

  it.each(['passwordHash', 'sessionVersion'])('refuses %s', (key) => {
    expect(userSchema.safeParse({ ...user, [key]: 'x' }).success).toBe(false);
  });
});

describe('authResponseSchema', () => {
  it('pairs an access token with the user', () => {
    expect(authResponseSchema.safeParse({ accessToken: 'a.b.c', user }).success).toBe(true);
  });

  it('refuses anything else, such as a refresh token', () => {
    expect(
      authResponseSchema.safeParse({ accessToken: 'a.b.c', user, refreshToken: 'x' }).success,
    ).toBe(false);
    expect(authResponseSchema.safeParse({ accessToken: '', user }).success).toBe(false);
  });
});

describe('verifyEmailResponseSchema', () => {
  it('holds the user only: the access token does not change', () => {
    expect(verifyEmailResponseSchema.safeParse({ user }).success).toBe(true);
    expect(verifyEmailResponseSchema.safeParse({ user, accessToken: 'a.b.c' }).success).toBe(false);
  });
});

describe('updateUserSchema', () => {
  const accepts = (body: object) => updateUserSchema.safeParse(body).success;

  it('accepts one changed field at a time', () => {
    expect(accepts({ name: 'Aminata Ndiaye' })).toBe(true);
    expect(accepts({ theme: 'dark' })).toBe(true);
    expect(accepts({ notifyUsage80: false })).toBe(true);
  });

  it('clears the display title and school when they are emptied', () => {
    expect(updateUserSchema.parse({ displayTitle: ' ', school: null })).toEqual({
      displayTitle: null,
      school: null,
    });
  });

  it('refuses an empty update and fields teachers cannot change here', () => {
    expect(accepts({})).toBe(false);
    for (const body of [{ email: 'b@example.edu' }, { plan: 'pro' }, { emailVerified: true }]) {
      expect(accepts(body)).toBe(false);
    }
  });

  it('refuses values outside the limits', () => {
    expect(accepts({ theme: 'blue' })).toBe(false);
    expect(accepts({ displayTitle: 'a'.repeat(101) })).toBe(false);
    expect(accepts({ school: 'a'.repeat(151) })).toBe(false);
  });
});

describe('deleteAccountSchema', () => {
  it('needs the email; the password is only for accounts that have one', () => {
    expect(deleteAccountSchema.safeParse({ confirmEmail: user.email }).success).toBe(true);
    expect(deleteAccountSchema.safeParse({ confirmEmail: user.email, password: 'x' }).success).toBe(
      true,
    );
    expect(deleteAccountSchema.safeParse({ password: 'x' }).success).toBe(false);
  });
});

describe('googleLinkResponseSchema', () => {
  it('holds the Google address to go to', () => {
    const url = 'https://accounts.google.com/o/oauth2/v2/auth?state=x';
    expect(googleLinkResponseSchema.parse({ url })).toEqual({ url });
    expect(googleLinkResponseSchema.safeParse({ url: 'not a url' }).success).toBe(false);
  });
});
