import { describe, expect, it } from 'vitest';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  googleCallbackQuerySchema,
  googleStartQuerySchema,
  resetPasswordSchema,
  signInSchema,
  signUpSchema,
  verifyEmailSchema,
} from './auth';

const signUp = {
  name: 'Aminata Ndiaye',
  email: 'a.ndiaye@example.edu',
  password: 'correct horse',
  acceptTerms: true,
};
const token = 'A-_z'.repeat(10) + 'abc';

describe('signUpSchema', () => {
  const accepts = (change: object) => signUpSchema.safeParse({ ...signUp, ...change }).success;

  it('accepts a valid sign-up, with or without a school', () => {
    expect(accepts({})).toBe(true);
    expect(accepts({ school: 'Université Cheikh Anta Diop' })).toBe(true);
  });

  it('trims the name and normalises the email', () => {
    const parsed = signUpSchema.parse({ ...signUp, name: ' Aminata ', email: ' A.N@Example.EDU ' });
    expect(parsed.name).toBe('Aminata');
    expect(parsed.email).toBe('a.n@example.edu');
  });

  it('treats an empty optional school as not given', () => {
    expect(signUpSchema.parse({ ...signUp, school: '  ' }).school).toBeUndefined();
  });

  it('keeps passwords between 10 and 128 characters and never trims them', () => {
    expect(accepts({ password: 'a'.repeat(9) })).toBe(false);
    expect(accepts({ password: 'a'.repeat(10) })).toBe(true);
    expect(accepts({ password: 'a'.repeat(128) })).toBe(true);
    expect(accepts({ password: 'a'.repeat(129) })).toBe(false);
    expect(signUpSchema.parse({ ...signUp, password: ' spaces kept ' }).password).toBe(
      ' spaces kept ',
    );
  });

  it('needs accepted terms, a real email and a name', () => {
    expect(accepts({ acceptTerms: false })).toBe(false);
    expect(accepts({ email: 'not-an-email' })).toBe(false);
    expect(accepts({ name: ' a ' })).toBe(false);
    expect(accepts({ name: 'a'.repeat(101) })).toBe(false);
  });

  it('rejects unknown keys', () => {
    expect(accepts({ plan: 'pro' })).toBe(false);
  });
});

describe('signInSchema', () => {
  const signIn = { email: signUp.email, password: 'short', keepSignedIn: false };

  it('does not reveal the password rules', () => {
    expect(signInSchema.safeParse(signIn).success).toBe(true);
  });

  it('still bounds the password', () => {
    expect(signInSchema.safeParse({ ...signIn, password: '' }).success).toBe(false);
    expect(signInSchema.safeParse({ ...signIn, password: 'a'.repeat(129) }).success).toBe(false);
  });
});

describe('verifyEmailSchema', () => {
  it('needs exactly 6 digits', () => {
    expect(verifyEmailSchema.safeParse({ code: '048291' }).success).toBe(true);
    for (const code of ['48291', '0482911', '04829a', '٠٤٨٢٩١', 482910]) {
      expect(verifyEmailSchema.safeParse({ code }).success).toBe(false);
    }
  });
});

describe('password schemas', () => {
  it('forgot password only takes an email', () => {
    expect(forgotPasswordSchema.parse({ email: 'A@Example.edu' })).toEqual({
      email: 'a@example.edu',
    });
  });

  it('reset needs a 43-character base64url token and a valid new password', () => {
    const password = 'correct horse';
    expect(resetPasswordSchema.safeParse({ token, password }).success).toBe(true);
    expect(resetPasswordSchema.safeParse({ token: token.slice(1), password }).success).toBe(false);
    expect(resetPasswordSchema.safeParse({ token: '+' + token.slice(1), password }).success).toBe(
      false,
    );
    expect(resetPasswordSchema.safeParse({ token, password: 'short' }).success).toBe(false);
  });

  it('change applies the rules to the new password only', () => {
    const accepts = (currentPassword: string, newPassword: string) =>
      changePasswordSchema.safeParse({ currentPassword, newPassword }).success;
    expect(accepts('old', 'correct horse')).toBe(true);
    expect(accepts('correct horse', 'new')).toBe(false);
  });
});

describe('Google sign-in queries', () => {
  it('start takes an optional next page and keep=1, and nothing else', () => {
    const accepts = (query: object) => googleStartQuerySchema.safeParse(query).success;
    expect(accepts({})).toBe(true);
    expect(accepts({ next: '/exams', keep: '1' })).toBe(true);
    expect(accepts({ keep: 'true' })).toBe(false);
    expect(accepts({ next: ['/a', '/b'] })).toBe(false);
    expect(accepts({ next: `/${'a'.repeat(4096)}` })).toBe(false);
    expect(accepts({ admin: '1' })).toBe(false);
  });

  it('callback keeps code, state and error and drops what Google adds', () => {
    expect(
      googleCallbackQuerySchema.parse({
        code: '4/0Ab',
        state: 's'.repeat(43),
        scope: 'openid email',
        authuser: '0',
        prompt: 'consent',
      }),
    ).toEqual({ code: '4/0Ab', state: 's'.repeat(43) });
    expect(googleCallbackQuerySchema.parse({ error: 'access_denied' })).toEqual({
      error: 'access_denied',
    });
  });

  it('callback refuses values of the wrong shape or size', () => {
    const accepts = (query: object) => googleCallbackQuerySchema.safeParse(query).success;
    expect(accepts({ code: ['a', 'b'] })).toBe(false);
    expect(accepts({ code: '' })).toBe(false);
    expect(accepts({ code: 'c'.repeat(2049) })).toBe(false);
    expect(accepts({ state: 's'.repeat(129) })).toBe(false);
  });
});
