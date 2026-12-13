import { createHash, randomUUID } from 'node:crypto';
import { verifyEmailResponseSchema } from '@gradify/shared';
import { Controller, Get } from '@nestjs/common';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../../src/common/decorators/currentUser.decorator';
import { TokensService } from '../../src/modules/auth/tokens';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { codeIn } from '../support/email';
import { createTeacher } from '../support/factories';

const PASSWORD = 'violet tractor 42 umbrella';
const MINUTE_MS = 60_000;

@Controller('test')
class ProbeController {
  /** Any ordinary route: needs a signed-in, verified teacher. */
  @Get('verified')
  verified(@CurrentUser() user: AuthenticatedUser) {
    return { id: user.id };
  }
}

describe('Email verification', () => {
  let db: TestDatabase;
  let t: TestApp;

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db, { controllers: [ProbeController] });
  });
  afterAll(async () => {
    await t.close();
    await db.close();
  });

  /** Signs up a new teacher and waits for their verification email. */
  async function signUp() {
    const email = `teacher-${randomUUID()}@example.edu`;
    const res = await t
      .http()
      .post('/api/auth/signup')
      .send({ name: 'Aminata Ndiaye', email, password: PASSWORD, acceptTerms: true })
      .expect(201);
    const message = await t.emails.waitFor(email);
    return {
      email,
      userId: res.body.user.id as string,
      token: res.body.accessToken as string,
      code: codeIn(message),
    };
  }

  const verify = (token: string | undefined, code: unknown) => {
    const req = t.http().post('/api/auth/verify-email');
    return (token ? req.set('Authorization', `Bearer ${token}`) : req).send({ code });
  };

  const resend = (token?: string) => {
    const req = t.http().post('/api/auth/verify-email/resend');
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };

  /** Any 6-digit code other than this one. */
  const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

  const activeCode = (userId: string) =>
    db.prisma.emailCode.findFirstOrThrow({ where: { userId, usedAt: null } });

  /** Pretends the current code was sent `msAgo` milliseconds ago. */
  async function sentAgo(userId: string, msAgo: number) {
    const { id } = await activeCode(userId);
    await db.prisma.emailCode.update({
      where: { id },
      data: { expiresAt: new Date(Date.now() + 15 * MINUTE_MS - msAgo) },
    });
  }

  describe('sign-up', () => {
    it('sends one email with the code in both parts, named with APP_NAME', async () => {
      const { email, code } = await signUp();

      const [message, ...others] = t.emails.to(email);
      expect(others).toHaveLength(0);
      expect(message!.subject).toBe(`${code} is your Test App verification code`);
      expect(message!.text).toContain(code);
      expect(message!.html).toContain(code);
      expect(message!.text).toContain('expires in 15 minutes');
      expect(message!.from).toBe('no-reply@example.com');
    });

    it('stores only a keyed hash of the code, valid for 15 minutes', async () => {
      const { userId, code } = await signUp();

      const row = await activeCode(userId);
      expect(row.purpose).toBe('verify_email');
      expect(row.attempts).toBe(0);
      expect(row.codeHash).not.toContain(code);
      expect(row.codeHash).not.toBe(createHash('sha256').update(code).digest('hex'));
      const ttl = row.expiresAt.getTime() - Date.now();
      expect(ttl).toBeGreaterThan(14 * MINUTE_MS);
      expect(ttl).toBeLessThanOrEqual(15 * MINUTE_MS);
    });

    it('sends nothing when the sign-up fails', async () => {
      const { email } = await signUp();

      await t
        .http()
        .post('/api/auth/signup')
        .send({ name: 'Someone Else', email, password: PASSWORD, acceptTerms: true })
        .expect(409);

      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(t.emails.to(email)).toHaveLength(1);
    });
  });

  describe('POST /api/auth/verify-email', () => {
    it('verifies the teacher and unlocks every route', async () => {
      const { token, code, userId } = await signUp();
      await t.http().get('/api/test/verified').set('Authorization', `Bearer ${token}`).expect(403);

      const res = await verify(token, code).expect(200);

      expect(verifyEmailResponseSchema.parse(res.body)).toEqual(res.body);
      expect(res.body.user).toMatchObject({ id: userId, emailVerified: true });
      expect(res.headers['cache-control']).toBe('no-store');
      // Same access token: the guard reads the verified state from the database.
      await t.http().get('/api/test/verified').set('Authorization', `Bearer ${token}`).expect(200);
      const row = await db.prisma.emailCode.findFirstOrThrow({ where: { userId } });
      expect(row.usedAt).not.toBeNull();
    });

    it('refuses a wrong code', async () => {
      const { token, code } = await signUp();

      const res = await verify(token, wrong(code)).expect(400);

      expect(res.body.error.code).toBe('CODE_INVALID');
    });

    it.each([['12345'], ['1234567'], ['12a456'], [123456], [null]])(
      'refuses a malformed code (%p) before counting a try',
      async (value) => {
        const { token, userId } = await signUp();

        const res = await verify(token, value).expect(400);

        expect(res.body.error.code).toBe('VALIDATION_ERROR');
        expect((await activeCode(userId)).attempts).toBe(0);
      },
    );

    it('refuses an expired code, even the right one', async () => {
      const { token, code, userId } = await signUp();
      const { id } = await activeCode(userId);
      await db.prisma.emailCode.update({
        where: { id },
        data: { expiresAt: new Date(Date.now() - 1_000) },
      });

      const res = await verify(token, code).expect(400);

      expect(res.body.error.code).toBe('CODE_EXPIRED');
    });

    it('needs a new code after 5 wrong tries', async () => {
      const { token, code, email, userId } = await signUp();

      for (let i = 0; i < 4; i++) {
        const res = await verify(token, wrong(code)).expect(400);
        expect(res.body.error.code).toBe('CODE_INVALID');
      }
      const fifth = await verify(token, wrong(code)).expect(429);
      expect(fifth.body.error.code).toBe('TOO_MANY_ATTEMPTS');

      // Even the right code is refused now.
      const right = await verify(token, code).expect(429);
      expect(right.body.error.code).toBe('TOO_MANY_ATTEMPTS');

      // A new code works.
      await sentAgo(userId, 61_000);
      await resend(token).expect(204);
      const fresh = codeIn(await t.emails.waitFor(email, 2));
      await verify(token, fresh).expect(200);
    });

    it('counts parallel guesses: never more than 5 tries', async () => {
      const { token, code, userId } = await signUp();

      const results = await Promise.all(
        Array.from({ length: 8 }, () => verify(token, wrong(code))),
      );

      const codes = results.map((res) => res.body.error.code as string);
      expect(codes.filter((c) => c === 'CODE_INVALID')).toHaveLength(4);
      expect(codes.filter((c) => c === 'TOO_MANY_ATTEMPTS')).toHaveLength(4);
      expect((await activeCode(userId)).attempts).toBe(5);
    });

    it('answers a teacher who is already verified with their profile', async () => {
      const { token, code } = await signUp();
      await verify(token, code).expect(200);

      const res = await verify(token, code).expect(200);

      expect(res.body.user.emailVerified).toBe(true);
    });

    it('needs a signed-in teacher', async () => {
      const res = await verify(undefined, '123456').expect(401);

      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });
  });

  describe('POST /api/auth/verify-email/resend', () => {
    it('waits 60 s after the last code', async () => {
      const { token } = await signUp();

      const res = await resend(token).expect(429);

      expect(res.body.error.code).toBe('RATE_LIMITED');
      const retryAfter = Number(res.headers['retry-after']);
      expect(retryAfter).toBeGreaterThan(55);
      expect(retryAfter).toBeLessThanOrEqual(60);
    });

    it('after the cooldown, sends a new code and retires the old one', async () => {
      const { token, code, userId, email } = await signUp();
      await sentAgo(userId, 61_000);

      await resend(token).expect(204);

      const fresh = codeIn(await t.emails.waitFor(email, 2));
      // One active code per teacher: the old one is gone.
      expect(await db.prisma.emailCode.count({ where: { userId } })).toBe(1);
      await resend(token).expect(429);
      if (fresh !== code) {
        const old = await verify(token, code).expect(400);
        expect(old.body.error.code).toBe('CODE_INVALID');
      }
      await verify(token, fresh).expect(200);
    });

    it('sends nothing to a teacher who is already verified', async () => {
      const user = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });
      const token = t.app.get(TokensService).signAccess(user);

      await resend(token).expect(204);

      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(t.emails.to(user.email)).toHaveLength(0);
    });

    it('needs a signed-in teacher', async () => {
      await resend().expect(401);
    });
  });

  it('limits each account to 10 verify and resend calls per 15 minutes', async () => {
    const { token, code } = await signUp();

    for (let i = 0; i < 9; i++) await verify(token, wrong(code));
    await resend(token).expect(429); // the cooldown, but it still counts
    const res = await verify(token, code).expect(429);

    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});
