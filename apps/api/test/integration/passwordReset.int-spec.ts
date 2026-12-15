import { randomUUID } from 'node:crypto';
import { authResponseSchema } from '@gradify/shared';
import { PasswordService } from '../../src/modules/auth/password';
import { TokensService } from '../../src/modules/auth/tokens';
import { cookiesOf, createTestApp, isCleared, nextIp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { resetTokenIn } from '../support/email';
import { createTeacher } from '../support/factories';

const PASSWORD = 'violet tractor 42 umbrella';
const NEW_PASSWORD = 'amber canoe 17 lantern';
const MINUTE_MS = 60_000;

describe('Password flows', () => {
  let db: TestDatabase;
  let t: TestApp;
  let tokens: TokensService;

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db);
    tokens = t.app.get(TokensService);
  });
  afterAll(async () => {
    await t.close();
    await db.close();
  });

  const email = () => `teacher-${randomUUID()}@example.edu`;

  async function teacher(data: { verified?: boolean; password?: boolean } = {}) {
    const { verified = true, password = true } = data;
    return createTeacher(db.prisma, {
      email: email(),
      passwordHash: password ? await new PasswordService().hash(PASSWORD) : null,
      emailVerifiedAt: verified ? new Date() : null,
    });
  }

  const forgot = (address: unknown, ip?: string) =>
    t.http(ip).post('/api/auth/password/forgot').send({ email: address });

  const reset = (token: unknown, password: unknown = NEW_PASSWORD) =>
    t.http().post('/api/auth/password/reset').send({ token, password });

  const signIn = (address: string, password: string, keepSignedIn = false) =>
    t.http().post('/api/auth/signin').send({ email: address, password, keepSignedIn });

  const refresh = (raw: string) =>
    t.http().post('/api/auth/refresh').set('Cookie', `gr_refresh=${raw}`);

  const me = (accessToken: string) =>
    t.http().get('/api/users/me').set('Authorization', `Bearer ${accessToken}`);

  /** Signs in on a new "device": its access token and refresh cookie. */
  async function device(address: string, password = PASSWORD, keepSignedIn = false) {
    const res = await signIn(address, password, keepSignedIn).expect(200);
    return {
      accessToken: res.body.accessToken as string,
      raw: cookiesOf(res)['gr_refresh']!.value,
    };
  }

  /** Asks for a reset link and returns the token from email number `count`. */
  async function requestToken(address: string, count = 1): Promise<string> {
    await forgot(address).expect(204);
    return resetTokenIn(await t.emails.waitFor(address, count));
  }

  const resetsOf = (userId: string) =>
    db.prisma.passwordReset.findMany({ where: { userId }, orderBy: { expiresAt: 'asc' } });

  /** Waits long enough for an email that is not coming. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

  describe('POST /api/auth/password/forgot', () => {
    it('emails a link with a 43-character token in the URL fragment', async () => {
      const user = await teacher();

      const res = await forgot(user.email.toUpperCase()).expect(204);

      expect(res.headers['cache-control']).toBe('no-store');
      const message = await t.emails.waitFor(user.email);
      expect(message.subject).toBe('Reset your Test App password');
      expect(message.text).toMatch(
        /http:\/\/localhost:3000\/reset-password#token=[A-Za-z0-9_-]{43}\b/,
      );
      expect(message.text).toContain('30 minutes');
    });

    it('stores only a hash of the token, valid for 30 minutes', async () => {
      const user = await teacher();
      const token = await requestToken(user.email);

      const [row, ...others] = await resetsOf(user.id);
      expect(others).toHaveLength(0);
      expect(row!.tokenHash).toBe(tokens.hashToken(token));
      expect(row!.tokenHash).not.toContain(token);
      expect(row!.usedAt).toBeNull();
      const ttl = row!.expiresAt.getTime() - Date.now();
      expect(ttl).toBeGreaterThan(29 * MINUTE_MS);
      expect(ttl).toBeLessThanOrEqual(30 * MINUTE_MS);
    });

    it('answers an unknown email exactly like a known one, and sends nothing', async () => {
      const user = await teacher();
      const unknown = email();

      const known = await forgot(user.email).expect(204);
      const missing = await forgot(unknown).expect(204);

      expect(missing.body).toEqual(known.body);
      expect(missing.text).toBe(known.text);
      expect(missing.headers['content-type']).toBe(known.headers['content-type']);
      expect(missing.headers['cache-control']).toBe(known.headers['cache-control']);
      expect(missing.headers['set-cookie']).toBe(known.headers['set-cookie']);
      await t.emails.waitFor(user.email);
      await settle();
      expect(t.emails.to(unknown)).toHaveLength(0);
    });

    it('sends nothing for a deleted account', async () => {
      const user = await teacher();
      await db.prisma.user.update({ where: { id: user.id }, data: { deletedAt: new Date() } });

      await forgot(user.email).expect(204);

      await settle();
      expect(t.emails.to(user.email)).toHaveLength(0);
    });

    it('sends a link to an account without a password, so it can add one', async () => {
      const user = await teacher({ password: false });

      await forgot(user.email).expect(204);

      await t.emails.waitFor(user.email);
    });

    it('limits each email to 3 a hour, the same for unknown and known emails', async () => {
      const user = await teacher();
      const unknown = email();

      for (let i = 0; i < 3; i++) {
        await forgot(user.email).expect(204);
        await forgot(unknown).expect(204);
      }
      const known = await forgot(user.email).expect(429);
      const missing = await forgot(unknown).expect(429);

      expect(missing.body).toEqual(known.body);
      expect(known.body.error.code).toBe('RATE_LIMITED');
      expect(Number(known.headers['retry-after'])).toBeGreaterThan(0);
      await t.emails.waitFor(user.email, 3);
      await settle();
      expect(t.emails.to(user.email)).toHaveLength(3);
    });

    it('limits each IP to 5 a hour', async () => {
      const ip = nextIp();
      for (let i = 0; i < 5; i++) await forgot(email(), ip).expect(204);

      const res = await forgot(email(), ip).expect(429);

      expect(res.body.error.code).toBe('RATE_LIMITED');
    });

    it('refuses a body that is not an email', async () => {
      const res = await forgot('not an email').expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('POST /api/auth/password/reset', () => {
    it('sets the new password and signs out every session', async () => {
      const user = await teacher();
      const laptop = await device(user.email);
      const phone = await device(user.email, PASSWORD, true);
      const token = await requestToken(user.email);

      const res = await reset(token).expect(204);

      expect(res.headers['cache-control']).toBe('no-store');
      // This browser is signed out cleanly.
      const cookies = cookiesOf(res);
      expect(isCleared(cookies['gr_refresh'])).toBe(true);
      expect(isCleared(cookies['gr_si'])).toBe(true);
      // Other sessions: old access tokens and refresh tokens no longer work.
      await me(laptop.accessToken).expect(401);
      await me(phone.accessToken).expect(401);
      await refresh(laptop.raw).expect(401);
      await refresh(phone.raw).expect(401);
      expect(await db.prisma.refreshToken.count({ where: { userId: user.id } })).toBe(0);
      // Only the new password works.
      await signIn(user.email, PASSWORD).expect(401);
      await signIn(user.email, NEW_PASSWORD).expect(200);
      const stored = await db.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(stored.sessionVersion).toBe(user.sessionVersion + 1);
      expect(stored.passwordChangedAt!.getTime()).toBeGreaterThan(Date.now() - MINUTE_MS);
      const [row] = await resetsOf(user.id);
      expect(row!.usedAt).not.toBeNull();
    });

    it('refuses a link that was already used', async () => {
      const user = await teacher();
      const token = await requestToken(user.email);
      await reset(token).expect(204);

      const res = await reset(token, 'another fine 99 password').expect(400);

      expect(res.body).toEqual({
        error: {
          code: 'RESET_TOKEN_INVALID',
          message: 'This reset link has expired or was already used. Request a new one.',
        },
      });
      await signIn(user.email, NEW_PASSWORD).expect(200);
    });

    it('lets only one of two parallel resets with one link through', async () => {
      const user = await teacher();
      const token = await requestToken(user.email);

      const results = await Promise.all([
        reset(token, 'first parallel 11 password'),
        reset(token, 'second parallel 22 password'),
      ]);

      expect(results.map((res) => res.status).sort()).toEqual([204, 400]);
    });

    it('refuses an expired link', async () => {
      const user = await teacher();
      const token = await requestToken(user.email);
      await db.prisma.passwordReset.updateMany({
        where: { userId: user.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      const res = await reset(token).expect(400);

      expect(res.body.error.code).toBe('RESET_TOKEN_INVALID');
      await signIn(user.email, PASSWORD).expect(200);
    });

    it('refuses an older link once a newer one was sent', async () => {
      const user = await teacher();
      const first = await requestToken(user.email, 1);
      const second = await requestToken(user.email, 2);

      await reset(first).expect(400);
      await reset(second).expect(204);
    });

    it('refuses an unknown or malformed token', async () => {
      const unknown = await reset('A'.repeat(43)).expect(400);
      const malformed = await reset('short').expect(400);

      expect(unknown.body.error.code).toBe('RESET_TOKEN_INVALID');
      expect(malformed.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('refuses a breached or short password and keeps the link usable', async () => {
      const user = await teacher();
      const token = await requestToken(user.email);

      const breached = await reset(token, 'qwertyuiop').expect(400);
      await reset(token, 'short').expect(400);

      expect(breached.body.error.details).toEqual([
        { path: 'password', message: expect.stringContaining('too common') },
      ]);
      await reset(token).expect(204);
    });

    it('ends a sign-in lockout', async () => {
      const user = await teacher();
      for (let i = 0; i < 5; i++) await signIn(user.email, 'wrong password').expect(401);
      await signIn(user.email, PASSWORD).expect(423);
      const token = await requestToken(user.email);

      await reset(token).expect(204);

      await signIn(user.email, NEW_PASSWORD).expect(200);
    });
  });

  describe('POST /api/auth/password/change', () => {
    const change = (
      accessToken: string | undefined,
      body: Record<string, unknown>,
      raw?: string,
    ) => {
      let req = t.http().post('/api/auth/password/change');
      if (accessToken) req = req.set('Authorization', `Bearer ${accessToken}`);
      if (raw) req = req.set('Cookie', `gr_refresh=${raw}`);
      return req.send(body);
    };

    it('changes the password, keeps this device signed in and signs out the others', async () => {
      const user = await teacher();
      const here = await device(user.email, PASSWORD, true);
      const other = await device(user.email);

      const res = await change(
        here.accessToken,
        { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
        here.raw,
      ).expect(200);

      expect(authResponseSchema.parse(res.body)).toEqual(res.body);
      expect(Date.now() - Date.parse(res.body.user.passwordChangedAt)).toBeLessThan(MINUTE_MS);
      expect(res.headers['cache-control']).toBe('no-store');
      // A new session for this device, still "Keep me signed in".
      const cookie = cookiesOf(res)['gr_refresh']!;
      expect(cookie.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(cookie.value).not.toBe(here.raw);
      expect(cookie.attributes['max-age']).toBe(String(30 * 24 * 3600));
      await me(res.body.accessToken).expect(200);
      await refresh(cookie.value).expect(200);
      // Every earlier token is dead, this device's old ones included.
      await me(here.accessToken).expect(401);
      await me(other.accessToken).expect(401);
      await refresh(other.raw).expect(401);
      await refresh(here.raw).expect(401);
      await signIn(user.email, PASSWORD).expect(401);
      await signIn(user.email, NEW_PASSWORD).expect(200);
    });

    it('starts a session family without a cookie, ending with the browser session', async () => {
      const user = await teacher();
      const here = await device(user.email);

      const res = await change(here.accessToken, {
        currentPassword: PASSWORD,
        newPassword: NEW_PASSWORD,
      }).expect(200);

      expect(cookiesOf(res)['gr_refresh']?.attributes).not.toHaveProperty('max-age');
    });

    it('refuses a wrong current password', async () => {
      const user = await teacher();
      const here = await device(user.email);

      const res = await change(here.accessToken, {
        currentPassword: 'not the password',
        newPassword: NEW_PASSWORD,
      }).expect(401);

      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
      await me(here.accessToken).expect(200);
      await signIn(user.email, PASSWORD).expect(200);
    });

    it('locks after 5 wrong current passwords', async () => {
      const user = await teacher();
      const here = await device(user.email);
      const wrong = { currentPassword: 'not the password', newPassword: NEW_PASSWORD };
      for (let i = 0; i < 5; i++) await change(here.accessToken, wrong).expect(401);

      const res = await change(here.accessToken, {
        currentPassword: PASSWORD,
        newPassword: NEW_PASSWORD,
      }).expect(423);

      expect(res.body.error.code).toBe('ACCOUNT_LOCKED');
    });

    it('refuses an account without a password', async () => {
      const user = await teacher({ password: false });
      const accessToken = tokens.signAccess(user);

      const res = await change(accessToken, {
        currentPassword: 'anything at all',
        newPassword: NEW_PASSWORD,
      }).expect(401);

      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    });

    it('refuses a breached new password', async () => {
      const user = await teacher();
      const here = await device(user.email);

      const res = await change(here.accessToken, {
        currentPassword: PASSWORD,
        newPassword: 'qwertyuiop',
      }).expect(400);

      expect(res.body.error.details).toEqual([
        { path: 'newPassword', message: expect.stringContaining('too common') },
      ]);
    });

    it('needs a signed-in, verified teacher', async () => {
      const body = { currentPassword: PASSWORD, newPassword: NEW_PASSWORD };
      await change(undefined, body).expect(401);

      const unverified = await teacher({ verified: false });
      const res = await change(tokens.signAccess(unverified), body).expect(403);

      expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    });
  });
});
