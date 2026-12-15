import { randomUUID } from 'node:crypto';
import { Controller, Get } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../../src/common/decorators/currentUser.decorator';
import { AuthService } from '../../src/modules/auth/auth.service';
import { PasswordService } from '../../src/modules/auth/password';
import { REFRESH_REUSE_GRACE_MS, RefreshTokenService } from '../../src/modules/auth/refresh';
import { TokensService } from '../../src/modules/auth/tokens';
import { cookiesOf, createTestApp, isCleared, nextIp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { createTeacher } from '../support/factories';
import { UsersService } from '../../src/modules/users/users.service';

const PASSWORD = 'violet tractor 42 umbrella';
const THIRTY_DAYS_SEC = 30 * 24 * 3600;

@Controller('test')
class ProbeController {
  /** Any ordinary route: needs a signed-in, verified teacher. */
  @Get('verified')
  verified(@CurrentUser() user: AuthenticatedUser) {
    return { id: user.id };
  }
}

describe('Teacher auth', () => {
  let db: TestDatabase;
  let t: TestApp;
  let tokens: TokensService;

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db, { controllers: [ProbeController] });
    tokens = t.app.get(TokensService);
  });
  afterAll(async () => {
    await t.close();
    await db.close();
  });

  const email = () => `teacher-${randomUUID()}@example.edu`;

  const signUp = (body: Record<string, unknown> = {}, ip?: string) =>
    t
      .http(ip)
      .post('/api/auth/signup')
      .send({
        name: 'Aminata Ndiaye',
        email: email(),
        password: PASSWORD,
        acceptTerms: true,
        ...body,
      });

  const signIn = (body: Record<string, unknown>, ip?: string) =>
    t
      .http(ip)
      .post('/api/auth/signin')
      .send({ password: PASSWORD, keepSignedIn: false, ...body });

  const refresh = (raw?: string) => {
    const req = t.http().post('/api/auth/refresh');
    return raw === undefined ? req : req.set('Cookie', `gr_refresh=${raw}`);
  };

  /** Makes a used token look as if it was rotated longer ago than the API forgives. */
  const agePastGrace = (raw: string) =>
    db.prisma.refreshToken.update({
      where: { tokenHash: tokens.hashToken(raw) },
      data: { usedAt: new Date(Date.now() - REFRESH_REUSE_GRACE_MS - 1000) },
    });

  /** A verified teacher with a password, created straight in the database. */
  async function verifiedTeacher(data: { email?: string } = {}) {
    const passwordHash = await new PasswordService().hash(PASSWORD);
    return createTeacher(db.prisma, {
      email: data.email ?? email(),
      passwordHash,
      emailVerifiedAt: new Date(),
    });
  }

  async function signedIn(keepSignedIn = false) {
    const user = await verifiedTeacher();
    const res = await signIn({ email: user.email, keepSignedIn }).expect(200);
    return {
      user,
      res,
      raw: cookiesOf(res)['gr_refresh']!.value,
      accessToken: res.body.accessToken,
    };
  }

  describe('POST /api/auth/signup', () => {
    it('creates an unverified teacher, signs them in and sets both cookies', async () => {
      const address = email();
      const res = await signUp({ email: address.toUpperCase(), school: 'UCAD' }).expect(201);

      expect(res.body).toEqual({
        accessToken: expect.any(String),
        user: expect.objectContaining({
          email: address,
          name: 'Aminata Ndiaye',
          school: 'UCAD',
          emailVerified: false,
          hasPassword: true,
          passwordChangedAt: expect.any(String),
          googleLinked: false,
          googleEmail: null,
        }),
      });
      expect(Date.now() - Date.parse(res.body.user.passwordChangedAt)).toBeLessThan(60_000);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(tokens.verifyAccess(res.body.accessToken).userId).toBe(res.body.user.id);

      // The test app runs on http://localhost, so no Secure (cookies.spec.ts covers https).
      const cookies = cookiesOf(res);
      expect(cookies['gr_refresh']?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(cookies['gr_refresh']?.attributes).toEqual({
        path: '/api/auth',
        httponly: true,
        samesite: 'Lax',
      });
      expect(cookies['gr_si']).toEqual({
        value: '1',
        attributes: { path: '/', samesite: 'Lax' },
      });

      const user = await db.prisma.user.findUniqueOrThrow({
        where: { email: address },
        omit: { passwordHash: false },
        include: { refreshTokens: true },
      });
      expect(user.passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
      expect(user.emailVerifiedAt).toBeNull();
      expect(user.lastLoginAt).not.toBeNull();
      // Without "Keep me signed in": a session family with a 12 h cap, stored as a hash only.
      expect(user.refreshTokens).toHaveLength(1);
      const [token] = user.refreshTokens;
      expect(token?.persistent).toBe(false);
      expect(token?.tokenHash).toBe(tokens.hashToken(cookies['gr_refresh']!.value));
      expect(token?.tokenHash).not.toContain(cookies['gr_refresh']!.value);
      expect(token!.expiresAt.getTime() - Date.now()).toBeGreaterThan(11.9 * 3600_000);
      expect(token!.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(12 * 3600_000);
    });

    it('refuses an email that is taken, in any case', async () => {
      const address = email();
      await signUp({ email: address }).expect(201);

      const res = await signUp({ email: address.toUpperCase() }).expect(409);

      expect(res.body.error.code).toBe('EMAIL_TAKEN');
      expect(res.headers['set-cookie']).toBeUndefined();
    });

    it.each([
      ['an unknown key', { plan: 'pro' }],
      ['a short password', { password: 'short' }],
      ['terms not accepted', { acceptTerms: false }],
      ['a bad email', { email: 'not-an-email' }],
    ])('refuses %s', async (_name, change) => {
      const res = await signUp(change).expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('refuses a breached password on the password field', async () => {
      const res = await signUp({ password: 'qwertyuiop' }).expect(400);

      expect(res.body.error).toEqual({
        code: 'VALIDATION_ERROR',
        message: expect.any(String),
        details: [{ path: 'password', message: expect.stringContaining('too common') }],
      });
    });

    it('allows 5 sign-ups an hour from one IP address', async () => {
      const ip = nextIp();
      for (let i = 0; i < 5; i++) await signUp({}, ip).expect(201);

      const res = await signUp({}, ip).expect(429);

      expect(res.body.error.code).toBe('RATE_LIMITED');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      await signUp({}).expect(201);
    });
  });

  describe('POST /api/auth/signin', () => {
    it('signs in with a session cookie by default', async () => {
      const user = await verifiedTeacher();

      const res = await signIn({ email: user.email.toUpperCase() }).expect(200);

      expect(res.body.user).toMatchObject({ id: user.id, emailVerified: true });
      expect(res.headers['cache-control']).toBe('no-store');
      const cookies = cookiesOf(res);
      expect(cookies['gr_refresh']?.attributes).not.toHaveProperty('max-age');
      expect(cookies['gr_si']?.attributes).not.toHaveProperty('max-age');
      const stored = await db.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(stored.lastLoginAt).not.toBeNull();
    });

    it('keeps the teacher signed in for 30 days when asked', async () => {
      const { user, res } = await signedIn(true);

      const cookies = cookiesOf(res);
      expect(cookies['gr_refresh']?.attributes['max-age']).toBe(String(THIRTY_DAYS_SEC));
      expect(cookies['gr_si']?.attributes['max-age']).toBe(String(THIRTY_DAYS_SEC));
      const [token] = await db.prisma.refreshToken.findMany({ where: { userId: user.id } });
      expect(token?.persistent).toBe(true);
      expect(token!.expiresAt.getTime() - Date.now()).toBeGreaterThan(29.9 * 86_400_000);
    });

    it('gives the same answer for a wrong password, an unknown email and a Google-only account', async () => {
      const user = await verifiedTeacher();
      const googleOnly = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });

      const wrong = await signIn({ email: user.email, password: 'not the password' }).expect(401);
      const unknown = await signIn({ email: email() }).expect(401);
      const google = await signIn({ email: googleOnly.email }).expect(401);

      expect(wrong.body).toEqual({
        error: { code: 'INVALID_CREDENTIALS', message: 'The email or password is incorrect.' },
      });
      expect(unknown.body).toEqual(wrong.body);
      expect(google.body).toEqual(wrong.body);
      for (const res of [wrong, unknown, google]) {
        expect(res.headers['set-cookie']).toBeUndefined();
      }
    });

    it('locks the account for 15 minutes after 5 failures, even with the right password', async () => {
      const user = await verifiedTeacher();
      for (let i = 0; i < 5; i++) {
        // A new IP each time: the lock is per account, not per address.
        await signIn({ email: user.email, password: 'wrong password' }).expect(401);
      }

      const res = await signIn({ email: user.email }).expect(423);

      expect(res.body.error).toEqual({
        code: 'ACCOUNT_LOCKED',
        message: 'Too many failed sign-ins. Try again in 15 minutes.',
      });
      expect(t.logs()).toContainEqual(
        expect.objectContaining({ level: 40, security: true, msg: expect.stringMatching(/lock/i) }),
      );
      expect(JSON.stringify(t.logs())).not.toContain(user.email);
    });

    it('locks an unknown email the same way, so a lock reveals nothing', async () => {
      const address = email();
      for (let i = 0; i < 5; i++) await signIn({ email: address }).expect(401);

      await signIn({ email: address }).expect(423);
    });

    it('starts counting again after a successful sign-in', async () => {
      const user = await verifiedTeacher();
      for (let i = 0; i < 4; i++) {
        await signIn({ email: user.email, password: 'wrong password' }).expect(401);
      }
      await signIn({ email: user.email }).expect(200);
      for (let i = 0; i < 4; i++) {
        await signIn({ email: user.email, password: 'wrong password' }).expect(401);
      }

      await signIn({ email: user.email }).expect(200);
    });

    it('allows 10 sign-in attempts a minute from one IP address', async () => {
      const ip = nextIp();
      for (let i = 0; i < 10; i++) await signIn({ email: email() }, ip).expect(401);

      const res = await signIn({ email: email() }, ip).expect(429);

      expect(res.body.error.code).toBe('RATE_LIMITED');
    });

    it('validates the body', async () => {
      await signIn({ email: email(), keepSignedIn: 'yes' }).expect(400);
      await signIn({ email: email(), extra: true }).expect(400);
    });

    it('refuses another site before any password is checked', async () => {
      const user = await verifiedTeacher();
      for (let i = 0; i < 5; i++) {
        const res = await signIn({ email: user.email, password: 'wrong password' })
          .set('Origin', 'https://evil.test')
          .expect(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
        expect(cookiesOf(res)).toEqual({});
      }

      // None of those counted towards the lockout.
      await signIn({ email: user.email }).expect(200);
    });
  });

  describe('while a password reset is being saved', () => {
    const NEW_HASH = 'the hash of the new password';

    /** Sends a request that checks the old password, and commits the reset while it runs. */
    async function duringReset(userId: string, send: () => Promise<{ status: number }>) {
      const passwords = t.app.get(PasswordService);
      const verify = passwords.verify.bind(passwords);
      let accepted = () => {};
      const oldPasswordAccepted = new Promise<void>((resolve) => (accepted = resolve));
      jest.spyOn(passwords, 'verify').mockImplementationOnce(async (...args) => {
        const valid = await verify(...args);
        if (valid) accepted();
        return valid;
      });
      return db.prisma
        .$transaction(
          async (tx) => {
            await tx.user.update({
              where: { id: userId },
              data: { passwordHash: NEW_HASH, sessionVersion: { increment: 1 } },
            });
            await tx.refreshToken.deleteMany({ where: { userId } });
            const answer = send();
            await oldPasswordAccepted;
            // Time to reach the write, which then waits for this transaction.
            await new Promise((resolve) => setTimeout(resolve, 300));
            return { answer };
          },
          { timeout: 10_000 },
        )
        .then(({ answer }) => answer);
    }

    it('refuses a sign-in with the old password', async () => {
      const user = await verifiedTeacher();

      const res = await duringReset(user.id, async () => signIn({ email: user.email }));

      expect(res).toMatchObject({
        status: 401,
        body: { error: { code: 'INVALID_CREDENTIALS' } },
      });
      expect(await db.prisma.refreshToken.count({ where: { userId: user.id } })).toBe(0);
    });

    it('refuses a password change that knew only the old password', async () => {
      const { user, accessToken } = await signedIn();

      const res = await duringReset(user.id, async () =>
        t
          .http()
          .post('/api/auth/password/change')
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ currentPassword: PASSWORD, newPassword: 'another tractor 43 parasol' }),
      );

      expect(res).toMatchObject({
        status: 401,
        body: { error: { code: 'INVALID_CREDENTIALS' } },
      });
      const stored = await db.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        omit: { passwordHash: false },
      });
      expect(stored.passwordHash).toBe(NEW_HASH);
      expect(await db.prisma.refreshToken.count({ where: { userId: user.id } })).toBe(0);
    });
  });

  describe('POST /api/auth/refresh', () => {
    it('rotates the refresh token inside its family and returns a new access token', async () => {
      const { user, raw } = await signedIn();

      const res = await refresh(raw).expect(200);

      expect(res.body.user.id).toBe(user.id);
      expect(tokens.verifyAccess(res.body.accessToken).userId).toBe(user.id);
      expect(res.headers['cache-control']).toBe('no-store');
      const next = cookiesOf(res)['gr_refresh']!.value;
      expect(next).not.toBe(raw);
      const old = await db.prisma.refreshToken.findUniqueOrThrow({
        where: { tokenHash: tokens.hashToken(raw) },
      });
      const fresh = await db.prisma.refreshToken.findUniqueOrThrow({
        where: { tokenHash: tokens.hashToken(next) },
      });
      expect(old.usedAt).not.toBeNull();
      expect(fresh.usedAt).toBeNull();
      expect(fresh.familyId).toBe(old.familyId);
      // A session family keeps the cap from sign-in.
      expect(fresh.expiresAt).toEqual(old.expiresAt);
      expect(fresh.persistent).toBe(false);
    });

    it('moves a persistent family 30 days on from the last refresh', async () => {
      const { raw } = await signedIn(true);
      await db.prisma.refreshToken.update({
        where: { tokenHash: tokens.hashToken(raw) },
        data: { expiresAt: new Date(Date.now() + 86_400_000) },
      });

      const res = await refresh(raw).expect(200);

      const cookie = cookiesOf(res)['gr_refresh']!;
      expect(cookie.attributes['max-age']).toBe(String(THIRTY_DAYS_SEC));
      const fresh = await db.prisma.refreshToken.findUniqueOrThrow({
        where: { tokenHash: tokens.hashToken(cookie.value) },
      });
      expect(fresh.persistent).toBe(true);
      expect(fresh.expiresAt.getTime() - Date.now()).toBeGreaterThan(29.9 * 86_400_000);
    });

    it.each([
      ['no cookie', undefined],
      ['an unknown token', 'A'.repeat(43)],
      ['a malformed token', 'not a token'],
    ])('answers UNAUTHENTICATED for %s and clears the cookies', async (_name, raw) => {
      const res = await refresh(raw).expect(401);

      expect(res.body.error.code).toBe('UNAUTHENTICATED');
      const cookies = cookiesOf(res);
      expect(isCleared(cookies['gr_refresh'])).toBe(true);
      expect(cookies['gr_refresh']?.attributes['path']).toBe('/api/auth');
      expect(isCleared(cookies['gr_si'])).toBe(true);
      expect(cookies['gr_si']?.attributes['path']).toBe('/');
    });

    it('refuses an expired token', async () => {
      const { raw } = await signedIn();
      await db.prisma.refreshToken.update({
        where: { tokenHash: tokens.hashToken(raw) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      const res = await refresh(raw).expect(401);

      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('revokes the whole family when a used token comes back', async () => {
      const { user, raw: first } = await signedIn();
      const other = await signIn({ email: user.email }).expect(200);
      const second = cookiesOf(await refresh(first).expect(200))['gr_refresh']!.value;
      await agePastGrace(first);

      const res = await refresh(first).expect(401);

      expect(res.body.error).toEqual({
        code: 'REFRESH_TOKEN_REUSED',
        message: 'For your security, please sign in again.',
      });
      expect(isCleared(cookiesOf(res)['gr_refresh'])).toBe(true);
      // The thief's token (or the victim's) no longer works.
      expect((await refresh(second).expect(401)).body.error.code).toBe('UNAUTHENTICATED');
      // Another device of the same teacher is a different family and keeps working.
      await refresh(cookiesOf(other)['gr_refresh']!.value).expect(200);
      expect(t.logs()).toContainEqual(
        expect.objectContaining({ level: 40, security: true, userId: user.id }),
      );
    });

    it('lets two tabs refresh at once with one token, and both sessions go on', async () => {
      const { raw } = await signedIn();

      const results = await Promise.all([refresh(raw), refresh(raw)]);

      expect(results.map((res) => res.status)).toEqual([200, 200]);
      const [first, second] = results.map((res) => cookiesOf(res)['gr_refresh']!.value);
      expect(first).not.toBe(second);
      await refresh(first).expect(200);
      await refresh(second).expect(200);
    });

    it('keeps the cookies when the server fails, so trying again works', async () => {
      const { raw } = await signedIn(true);
      const find = jest
        .spyOn(t.app.get(UsersService), 'findActive')
        .mockRejectedValueOnce(new Error('The database did not answer'));

      const res = await refresh(raw).expect(500);

      find.mockRestore();
      expect(cookiesOf(res)).toEqual({});
      // Nothing was rotated either: the same token is still the live one.
      const token = await db.prisma.refreshToken.findUniqueOrThrow({
        where: { tokenHash: tokens.hashToken(raw) },
      });
      expect(token.usedAt).toBeNull();
      await refresh(raw).expect(200);
    });

    it('cannot slip a new token past "Sign out of all devices"', async () => {
      const { user, raw } = await signedIn();
      let rotated = () => {};
      const isRotated = new Promise<void>((resolve) => (rotated = resolve));
      let commit = () => {};
      const mayCommit = new Promise<void>((resolve) => (commit = resolve));

      // The new token exists, but its transaction is still open.
      const rotation = t.app.get(RefreshTokenService).rotate(raw, {}, async () => {
        rotated();
        await mayCommit;
      });
      await isRotated;
      const signOutAll = t.app.get(AuthService).signOutAll(user.id);
      await new Promise((resolve) => setTimeout(resolve, 300));
      commit();
      await Promise.all([rotation, signOutAll]);

      expect(await db.prisma.refreshToken.count({ where: { userId: user.id } })).toBe(0);
    });

    it('refuses a deleted account', async () => {
      const { user, raw } = await signedIn();
      await db.prisma.user.update({ where: { id: user.id }, data: { deletedAt: new Date() } });

      await refresh(raw).expect(401);
    });
  });

  describe('POST /api/auth/signout', () => {
    it('deletes this refresh token and clears the cookies', async () => {
      const { raw } = await signedIn();

      const res = await t
        .http()
        .post('/api/auth/signout')
        .set('Cookie', `gr_refresh=${raw}`)
        .expect(204);

      expect(isCleared(cookiesOf(res)['gr_refresh'])).toBe(true);
      expect(isCleared(cookiesOf(res)['gr_si'])).toBe(true);
      expect(
        await db.prisma.refreshToken.count({ where: { tokenHash: tokens.hashToken(raw) } }),
      ).toBe(0);
      await refresh(raw).expect(401);
    });

    it('also ends the session of someone who already used a copy of the token', async () => {
      const { user, raw } = await signedIn();
      const other = await signIn({ email: user.email }).expect(200);
      const stolen = cookiesOf(await refresh(raw).expect(200))['gr_refresh']!.value;

      await t.http().post('/api/auth/signout').set('Cookie', `gr_refresh=${raw}`).expect(204);

      await refresh(stolen).expect(401);
      // Another device stays signed in.
      await refresh(cookiesOf(other)['gr_refresh']!.value).expect(200);
    });

    it('answers 204 without a cookie too', async () => {
      const res = await t.http().post('/api/auth/signout').expect(204);

      expect(isCleared(cookiesOf(res)['gr_refresh'])).toBe(true);
    });
  });

  describe('POST /api/auth/signout-all', () => {
    it('needs an access token', async () => {
      const res = await t.http().post('/api/auth/signout-all').expect(401);

      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('ends every session: refresh tokens deleted and old access tokens refused', async () => {
      const { user, raw, accessToken } = await signedIn();
      await signIn({ email: user.email, keepSignedIn: true }).expect(200);

      const res = await t
        .http()
        .post('/api/auth/signout-all')
        .set('Authorization', `Bearer ${accessToken}`)
        .set('Cookie', `gr_refresh=${raw}`)
        .expect(204);

      expect(isCleared(cookiesOf(res)['gr_refresh'])).toBe(true);
      const stored = await db.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(stored.sessionVersion).toBe(user.sessionVersion + 1);
      expect(await db.prisma.refreshToken.count({ where: { userId: user.id } })).toBe(0);
      const me = await t
        .http()
        .get('/api/users/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(401);
      expect(me.body.error.code).toBe('UNAUTHENTICATED');
    });
  });

  describe('guards', () => {
    const probe = (token?: string) => {
      const req = t.http().get('/api/test/verified');
      return token === undefined ? req : req.set('Authorization', `Bearer ${token}`);
    };

    it('lets a verified teacher through', async () => {
      const { user, accessToken } = await signedIn();

      await probe(accessToken).expect(200, { id: user.id });
    });

    it.each([
      ['no token', undefined],
      ['a malformed token', 'nope'],
      ['another secret', jwt.sign({ sub: randomUUID(), typ: 'teacher', sv: 0 }, 'x'.repeat(64))],
      [
        'a student token',
        jwt.sign({ sub: randomUUID(), sid: randomUUID(), typ: 'student' }, 'j'.repeat(64)),
      ],
      ['an unknown user', jwt.sign({ sub: randomUUID(), typ: 'teacher', sv: 0 }, 'j'.repeat(64))],
    ])('refuses %s as UNAUTHENTICATED', async (_name, token) => {
      const res = await probe(token).expect(401);

      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('refuses a non-bearer Authorization header', async () => {
      const { accessToken } = await signedIn();

      await t.http().get('/api/test/verified').set('Authorization', accessToken).expect(401);
      await t
        .http()
        .get('/api/test/verified')
        .set('Authorization', `Basic ${accessToken}`)
        .expect(401);
    });

    it('answers TOKEN_EXPIRED for an expired token', async () => {
      const user = await verifiedTeacher();
      const expired = jwt.sign(
        { sub: user.id, typ: 'teacher', sv: 0, exp: Math.floor(Date.now() / 1000) - 10 },
        'j'.repeat(64),
      );

      const res = await probe(expired).expect(401);

      expect(res.body.error.code).toBe('TOKEN_EXPIRED');
    });

    it('refuses a token of a deleted account', async () => {
      const { user, accessToken } = await signedIn();
      await db.prisma.user.update({ where: { id: user.id }, data: { deletedAt: new Date() } });

      await probe(accessToken).expect(401);
    });

    it('keeps unverified teachers out of ordinary routes, but not out of their own session', async () => {
      const signup = await signUp().expect(201);
      const { accessToken } = signup.body;
      const raw = cookiesOf(signup)['gr_refresh']!.value;

      const blocked = await probe(accessToken).expect(403);
      expect(blocked.body.error).toEqual({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Verify your email to continue.',
      });

      await t.http().get('/api/users/me').set('Authorization', `Bearer ${accessToken}`).expect(200);
      const refreshed = await refresh(raw).expect(200);
      await t
        .http()
        .post('/api/auth/signout-all')
        .set('Authorization', `Bearer ${refreshed.body.accessToken}`)
        .expect(204);
    });
  });
});
