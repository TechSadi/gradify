import { randomUUID } from 'node:crypto';
import { userSchema } from '@gradify/shared';
import { PasswordService } from '../../src/modules/auth/password';
import { TokensService } from '../../src/modules/auth/tokens';
import { cookiesOf, createTestApp, isCleared, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { createHistory, createTeacher } from '../support/factories';

const PASSWORD = 'violet tractor 42 umbrella';

describe('/api/users/me', () => {
  let db: TestDatabase;
  let t: TestApp;
  let tokens: TokensService;
  let passwordHash: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db);
    tokens = t.app.get(TokensService);
    passwordHash = await new PasswordService().hash(PASSWORD);
  });
  afterAll(async () => {
    await t.close();
    await db.close();
  });

  const email = () => `teacher-${randomUUID()}@example.edu`;

  /** A verified teacher; with a password unless `password: false`. */
  const teacher = ({ password = true, verified = true } = {}) =>
    createTeacher(db.prisma, {
      email: email(),
      name: 'Dr. Aminata Ndiaye',
      passwordHash: password ? passwordHash : null,
      passwordChangedAt: password ? new Date('2026-09-01T10:00:00Z') : null,
      emailVerifiedAt: verified ? new Date() : null,
    });

  const linkGoogle = (user: { id: string }, address = 'aminata@gmail.com') =>
    db.prisma.oauthAccount.create({
      data: {
        userId: user.id,
        provider: 'google',
        providerUserId: `google-${user.id}`,
        email: address,
      },
    });

  const authed = <T extends { set(name: string, value: string): T }>(req: T, token?: string) =>
    token === undefined ? req : req.set('Authorization', `Bearer ${token}`);

  const me = (token?: string) => authed(t.http().get('/api/users/me'), token);
  const patch = (token: string | undefined, body: unknown) =>
    authed(t.http().patch('/api/users/me'), token).send(body as object);
  const remove = (token: string | undefined, body: unknown, ip?: string) =>
    authed(t.http(ip).delete('/api/users/me'), token).send(body as object);

  describe('GET', () => {
    it('needs a signed-in teacher', async () => {
      const res = await me().expect(401);

      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('returns exactly the shared user fields', async () => {
      const user = await createTeacher(db.prisma, {
        name: 'Dr. Aminata Ndiaye',
        displayTitle: 'Lecturer',
        passwordHash: '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2g',
        passwordChangedAt: new Date('2026-09-01T10:00:00Z'),
        emailVerifiedAt: new Date(),
        theme: 'dark',
      });

      const res = await me(tokens.signAccess(user)).expect(200);

      expect(userSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual({
        id: user.id,
        email: user.email,
        emailVerified: true,
        name: 'Dr. Aminata Ndiaye',
        displayTitle: 'Lecturer',
        school: null,
        avatarUrl: null,
        plan: 'free',
        theme: 'dark',
        notifyResultsReady: true,
        notifyImportFinished: true,
        notifyUsage80: true,
        hasPassword: true,
        passwordChangedAt: '2026-09-01T10:00:00.000Z',
        googleLinked: false,
        googleEmail: null,
      });
      expect(JSON.stringify(res.body)).not.toContain('argon2id');
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('reports a Google-only account and the Google address, which may differ', async () => {
      const user = await teacher({ password: false });
      await linkGoogle(user);

      const res = await me(tokens.signAccess(user)).expect(200);

      expect(res.body).toMatchObject({
        hasPassword: false,
        passwordChangedAt: null,
        googleLinked: true,
        googleEmail: 'aminata@gmail.com',
      });
    });
  });

  describe('PATCH', () => {
    it('saves the profile and returns the teacher', async () => {
      const user = await teacher();

      const res = await patch(tokens.signAccess(user), {
        name: '  Aminata Ndiaye ',
        displayTitle: 'Senior lecturer',
        school: 'Université Cheikh Anta Diop',
      }).expect(200);

      expect(userSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toMatchObject({
        name: 'Aminata Ndiaye',
        displayTitle: 'Senior lecturer',
        school: 'Université Cheikh Anta Diop',
      });
      expect(res.headers['cache-control']).toBe('no-store');
      const stored = await db.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(stored).toMatchObject({ name: 'Aminata Ndiaye', displayTitle: 'Senior lecturer' });
    });

    it('changes only the fields it is sent, and clears emptied ones', async () => {
      const user = await createTeacher(db.prisma, {
        email: email(),
        name: 'Awa Diop',
        displayTitle: 'Lecturer',
        school: 'UCAD',
        emailVerifiedAt: new Date(),
      });

      const res = await patch(tokens.signAccess(user), { displayTitle: '  ' }).expect(200);

      expect(res.body).toMatchObject({ name: 'Awa Diop', displayTitle: null, school: 'UCAD' });
    });

    it('saves the appearance on the account', async () => {
      const user = await teacher();

      await patch(tokens.signAccess(user), { theme: 'dark' }).expect(200);

      const res = await me(tokens.signAccess(user)).expect(200);
      expect(res.body.theme).toBe('dark');
    });

    it.each([
      ['an empty body', {}],
      ['the email', { email: 'someone@example.edu' }],
      ['the plan', { plan: 'pro' }],
      ['an unknown theme', { theme: 'blue' }],
      ['a name that is too short', { name: 'A' }],
    ])('refuses %s', async (_label, body) => {
      const user = await teacher();

      const res = await patch(tokens.signAccess(user), body).expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('needs a signed-in, verified teacher', async () => {
      await patch(undefined, { name: 'Awa Diop' }).expect(401);
      const user = await teacher({ verified: false });

      const res = await patch(tokens.signAccess(user), { name: 'Awa Diop' }).expect(403);

      expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    });
  });

  describe('DELETE', () => {
    it('deletes the teacher and everything they own, and signs this browser out', async () => {
      const history = await createHistory(db.prisma);
      const user = await db.prisma.user.update({
        where: { id: history.teacher.id },
        data: { passwordHash, emailVerifiedAt: new Date() },
      });
      const signIn = await t
        .http()
        .post('/api/auth/signin')
        .send({ email: user.email, password: PASSWORD, keepSignedIn: true })
        .expect(200);
      const accessToken = signIn.body.accessToken as string;

      const res = await remove(accessToken, {
        confirmEmail: user.email.toUpperCase(),
        password: PASSWORD,
      }).expect(204);

      const cookies = cookiesOf(res);
      expect(isCleared(cookies['gr_refresh'])).toBe(true);
      expect(isCleared(cookies['gr_si'])).toBe(true);
      expect(await db.prisma.user.count({ where: { id: user.id } })).toBe(0);
      expect(await db.prisma.exam.count({ where: { id: history.exam.id } })).toBe(0);
      expect(await db.prisma.examVersion.count({ where: { id: history.version.id } })).toBe(0);
      expect(await db.prisma.examSession.count({ where: { id: history.session.id } })).toBe(0);
      expect(await db.prisma.attempt.count({ where: { id: history.attempt.id } })).toBe(0);
      expect(await db.prisma.refreshToken.count({ where: { userId: user.id } })).toBe(0);
      // The old access token no longer works, and the email is free again.
      await me(accessToken).expect(401);
      await t
        .http()
        .post('/api/auth/signin')
        .send({ email: user.email, password: PASSWORD, keepSignedIn: false })
        .expect(401);
    });

    it('keeps audit rows but forgets who did them', async () => {
      const user = await teacher();
      const row = await db.prisma.auditLog.create({
        data: {
          actorType: 'teacher',
          actorId: user.id,
          action: 'auth.signin',
          targetType: 'user',
          targetId: user.id,
          ip: '198.51.100.7',
          userAgent: 'Test browser',
        },
      });

      await remove(tokens.signAccess(user), {
        confirmEmail: user.email,
        password: PASSWORD,
      }).expect(204);

      const kept = await db.prisma.auditLog.findUniqueOrThrow({ where: { id: row.id } });
      expect(kept).toMatchObject({
        action: 'auth.signin',
        actorId: null,
        ip: null,
        userAgent: null,
      });
    });

    it('deletes a Google-only account with the email alone', async () => {
      const user = await teacher({ password: false });
      await linkGoogle(user);

      await remove(tokens.signAccess(user), { confirmEmail: user.email }).expect(204);

      expect(await db.prisma.user.count({ where: { id: user.id } })).toBe(0);
      expect(await db.prisma.oauthAccount.count({ where: { userId: user.id } })).toBe(0);
    });

    it('refuses an email that is not the account email', async () => {
      const user = await teacher();

      const res = await remove(tokens.signAccess(user), {
        confirmEmail: email(),
        password: PASSWORD,
      }).expect(400);

      expect(res.body.error).toMatchObject({
        code: 'VALIDATION_ERROR',
        details: [{ path: 'confirmEmail', message: 'This doesn’t match your account email.' }],
      });
      expect(await db.prisma.user.count({ where: { id: user.id } })).toBe(1);
    });

    it('needs the password of an account that has one', async () => {
      const user = await teacher();
      const token = tokens.signAccess(user);

      const missing = await remove(token, { confirmEmail: user.email }).expect(400);
      expect(missing.body.error.details).toEqual([
        { path: 'password', message: 'Enter your password.' },
      ]);
      const wrong = await remove(token, { confirmEmail: user.email, password: 'wrong' }).expect(
        401,
      );
      expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(await db.prisma.user.count({ where: { id: user.id } })).toBe(1);
    });

    it('counts wrong passwords towards the sign-in lockout', async () => {
      const user = await teacher();
      const token = tokens.signAccess(user);
      for (let i = 0; i < 5; i++) {
        await remove(token, { confirmEmail: user.email, password: `wrong ${i}` }).expect(401);
      }

      const res = await remove(token, { confirmEmail: user.email, password: PASSWORD }).expect(423);

      expect(res.body.error.code).toBe('ACCOUNT_LOCKED');
      expect(await db.prisma.user.count({ where: { id: user.id } })).toBe(1);
    });

    it('limits each IP to 5 tries in 15 minutes', async () => {
      const user = await teacher();
      const token = tokens.signAccess(user);
      const ip = '203.0.113.77';
      for (let i = 0; i < 5; i++) {
        await remove(token, { confirmEmail: email() }, ip).expect(400);
      }

      const res = await remove(token, { confirmEmail: email() }, ip).expect(429);

      expect(res.body.error.code).toBe('RATE_LIMITED');
    });

    it('needs a signed-in, verified teacher', async () => {
      await remove(undefined, { confirmEmail: email() }).expect(401);
      const user = await teacher({ verified: false });

      await remove(tokens.signAccess(user), {
        confirmEmail: user.email,
        password: PASSWORD,
      }).expect(403);
      expect(await db.prisma.user.count({ where: { id: user.id } })).toBe(1);
    });
  });
});
