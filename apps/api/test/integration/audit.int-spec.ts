import { randomUUID } from 'node:crypto';
import { DEFAULT_DELIVERY, SIGN_IN_LOCKOUT, studentAttemptSchema } from '@gradify/shared';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { Prisma } from '../../src/generated/prisma/client';
import { type AuditEntry, AuditService } from '../../src/modules/audit/audit.service';
import { GOOGLE_JWKS, GoogleClient } from '../../src/modules/auth/google/google.client';
import { PasswordService } from '../../src/modules/auth/password';
import { TokensService } from '../../src/modules/auth/tokens';
import { createTestApp, nextIp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { resetTokenIn } from '../support/email';
import {
  createExam,
  createExamSession,
  createParticipant,
  createQuestion,
  createTeacher,
} from '../support/factories';
import { closeSockets, connectSocket, emitAck, listenTestApp } from '../support/socket';

const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const PASSWORD = 'violet tractor 42 umbrella';
const NEW_PASSWORD = 'amber canoe 17 lantern';
const WRONG_PASSWORD = 'not the right password';
const NAME = 'Aminata Ndiaye';
const BROWSER = 'Audit test browser/1.0';

type Action = AuditEntry['action'];

/** Every action of docs/ARCHITECTURE.md (Audit log), done as a user does it, leaves its row. */
describe('audit log', () => {
  let db: TestDatabase;
  let t: TestApp;
  let tokens: TokensService;
  let url: string;
  let passwordHash: string;
  let signIdToken: (claims: Record<string, unknown>) => Promise<string>;

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'test', alg: 'RS256' };
    signIdToken = (claims) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: 'test' })
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(privateKey);
    db = await createTestDatabase();
    t = await createTestApp(db, {
      env: { GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 'test-secret' },
      overrides: [{ provide: GOOGLE_JWKS, useValue: createLocalJWKSet({ keys: [jwk] }) }],
    });
    tokens = t.app.get(TokensService);
    url = await listenTestApp(t);
    passwordHash = await new PasswordService().hash(PASSWORD);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    closeSockets();
  });
  afterAll(async () => {
    closeSockets();
    await t.close();
    await db.close();
  });

  const email = () => `teacher-${randomUUID()}@example.edu`;
  const teacher = (data: Partial<Prisma.UserUncheckedCreateInput> = {}) =>
    createTeacher(db.prisma, {
      email: email(),
      name: NAME,
      passwordHash,
      emailVerifiedAt: new Date(),
      ...data,
    });
  type Teacher = Awaited<ReturnType<typeof teacher>>;

  const bearer = (user: Teacher) => ({ Authorization: `Bearer ${tokens.signAccess(user)}` });

  const rowsOf = (action: Action, targetId: string) =>
    db.prisma.auditLog.findMany({ where: { action, targetId }, orderBy: { at: 'asc' } });
  const signInRowsFor = (userId: string) => rowsOf('auth.signin', userId);

  /** The one row of this action on this target. */
  const rowOf = async (action: Action, targetId: string) => {
    const rows = await rowsOf(action, targetId);
    expect(rows).toHaveLength(1);
    return rows[0]!;
  };

  const signIn = (address: string, password = PASSWORD, ip?: string) =>
    t
      .http(ip)
      .post('/api/auth/signin')
      .set('User-Agent', BROWSER)
      .send({ email: address, password, keepSignedIn: false });

  const signUp = (address: string, ip?: string) =>
    t
      .http(ip)
      .post('/api/auth/signup')
      .set('User-Agent', BROWSER)
      .send({ name: NAME, email: address, password: PASSWORD, acceptTerms: true });

  const signOutAll = (user: Teacher, ip?: string) =>
    t.http(ip).post('/api/auth/signout-all').set(bearer(user)).set('User-Agent', BROWSER);

  /** `emails`: how many emails the address has had once the link arrives. */
  const resetPassword = async (address: string, { ip = nextIp(), emails = 1 } = {}) => {
    await t.http().post('/api/auth/password/forgot').send({ email: address }).expect(204);
    const token = resetTokenIn(await t.emails.waitFor(address, emails));
    return t
      .http(ip)
      .post('/api/auth/password/reset')
      .set('User-Agent', BROWSER)
      .send({ token, password: NEW_PASSWORD });
  };

  const deleteAccount = (user: Teacher) =>
    t
      .http()
      .delete('/api/users/me')
      .set(bearer(user))
      .set('User-Agent', BROWSER)
      .send({ confirmEmail: user.email, password: PASSWORD });

  const deleteExam = (user: Teacher, examId: string) =>
    t.http().delete(`/api/exams/${examId}`).set(bearer(user));

  /** Finishes a Google flow that `agent` started and `location` leads to. */
  const googleCallback = async (
    agent: ReturnType<TestApp['http']>,
    location: string,
    claims: { sub: string; email: string },
  ) => {
    const params = new URL(location).searchParams;
    jest.spyOn(t.app.get(GoogleClient), 'exchangeCode').mockResolvedValueOnce(
      await signIdToken({
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        email_verified: true,
        name: NAME,
        nonce: params.get('nonce'),
        ...claims,
      }),
    );
    return agent
      .get('/api/auth/google/callback')
      .set('User-Agent', BROWSER)
      .query({ code: 'the-code', state: params.get('state') });
  };
  const googleSignIn = async (address: string, { ip = nextIp(), sub = randomUUID() } = {}) => {
    const agent = t.http(ip);
    const started = await agent.get('/api/auth/google/start').expect(302);
    return googleCallback(agent, String(started.headers['location']), { sub, email: address });
  };

  /** A live session in its lobby, its owner's socket and one student online. */
  const liveSession = async () => {
    const exam = await createExamSession(db.prisma, {
      mode: 'live',
      state: 'lobby',
      opensAt: null,
      closesAt: null,
    });
    const participant = await createParticipant(db.prisma, exam.session.id);
    await connectSocket(
      url,
      tokens.signStudent({
        participantId: participant.id,
        sessionId: exam.session.id,
        tokenHash: participant.tokenHash,
      }),
    );
    const owner = await connectSocket(url, tokens.signAccess(exam.teacher));
    const run = async (
      event: 'session:start' | 'session:pause' | 'session:resume' | 'session:end',
    ) => {
      const ack = await emitAck(owner, event, { sessionId: exam.session.id });
      if (!ack.ok) throw new Error(`Refused: ${ack.error.code}`);
    };
    return { ...exam, sessionId: exam.session.id, participant, owner, run };
  };

  describe('auth.signin', () => {
    it('records a sign-in with a password, and where it came from', async () => {
      const user = await teacher();
      const ip = nextIp();

      await signIn(user.email, PASSWORD, ip).expect(200);

      expect(await rowOf('auth.signin', user.id)).toMatchObject({
        actorType: 'teacher',
        actorId: user.id,
        targetType: 'user',
        metadata: { method: 'password' },
        ip,
        userAgent: BROWSER,
      });
      expect(await rowsOf('auth.signin_failed', user.id)).toEqual([]);
    });

    it('records the sign-in that comes with a sign-up', async () => {
      const ip = nextIp();

      const res = await signUp(email(), ip).expect(201);

      const id = res.body.user.id as string;
      expect(await rowOf('auth.signin', id)).toMatchObject({
        actorType: 'teacher',
        actorId: id,
        targetType: 'user',
        metadata: { method: 'signup' },
        ip,
        userAgent: BROWSER,
      });
    });

    it('records a sign-in with Google', async () => {
      const address = email();
      const ip = nextIp();

      const res = await googleSignIn(address, { ip });

      expect(res.headers['location']).toBe('/dashboard');
      const user = await db.prisma.user.findUniqueOrThrow({ where: { email: address } });
      expect(await rowOf('auth.signin', user.id)).toMatchObject({
        actorType: 'teacher',
        actorId: user.id,
        targetType: 'user',
        metadata: { method: 'google' },
        ip,
        userAgent: BROWSER,
      });
    });

    it('does not count a refresh as a sign-in', async () => {
      const user = await teacher();
      const agent = t.http();
      await agent
        .post('/api/auth/signin')
        .send({ email: user.email, password: PASSWORD, keepSignedIn: false })
        .expect(200);

      await agent.post('/api/auth/refresh').expect(200);

      expect(await signInRowsFor(user.id)).toHaveLength(1);
    });

    it('does not count linking Google from Settings as a sign-in', async () => {
      const user = await teacher();
      const agent = t.http();
      const signedIn = await agent
        .post('/api/auth/signin')
        .send({ email: user.email, password: PASSWORD, keepSignedIn: false })
        .expect(200);
      const link = await agent
        .post('/api/auth/google/link')
        .set('Authorization', `Bearer ${String(signedIn.body.accessToken)}`)
        .expect(200);

      const res = await googleCallback(agent, link.body.url as string, {
        sub: randomUUID(),
        email: user.email,
      });

      expect(res.headers['location']).toContain('linked');
      expect(await db.prisma.oauthAccount.count({ where: { userId: user.id } })).toBe(1);
      expect(await signInRowsFor(user.id)).toHaveLength(1);
    });
  });

  describe('auth.signin_failed', () => {
    it.each([
      ['a wrong password', {}],
      ['an account without a password', { passwordHash: null }],
    ])('records %s against the account that was tried', async (_label, data) => {
      const user = await teacher(data);
      const ip = nextIp();

      await signIn(user.email, WRONG_PASSWORD, ip).expect(401);

      expect(await rowOf('auth.signin_failed', user.id)).toMatchObject({
        actorType: 'teacher',
        actorId: user.id,
        targetType: 'user',
        metadata: {},
        ip,
        userAgent: BROWSER,
      });
      expect(await signInRowsFor(user.id)).toEqual([]);
    });

    it('records an unknown email as unknown, without the email', async () => {
      const ip = nextIp();

      await signIn(email(), WRONG_PASSWORD, ip).expect(401);

      const rows = await db.prisma.auditLog.findMany({ where: { ip } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        actorType: 'teacher',
        actorId: null,
        action: 'auth.signin_failed',
        targetType: 'user',
        targetId: 'unknown',
        metadata: {},
        userAgent: BROWSER,
      });
    });

    it('adds no row while the account is locked', async () => {
      const user = await teacher();
      for (let i = 0; i < SIGN_IN_LOCKOUT.maxFailures; i++) {
        await signIn(user.email, WRONG_PASSWORD).expect(401);
      }

      const wrong = await signIn(user.email, WRONG_PASSWORD);
      const right = await signIn(user.email);

      expect(wrong.body.error.code).toBe('ACCOUNT_LOCKED');
      expect(right.body.error.code).toBe('ACCOUNT_LOCKED');
      expect(await rowsOf('auth.signin_failed', user.id)).toHaveLength(SIGN_IN_LOCKOUT.maxFailures);
      expect(await signInRowsFor(user.id)).toEqual([]);
    });
  });

  it('auth.password_reset', async () => {
    const user = await teacher();
    const ip = nextIp();

    expect((await resetPassword(user.email, { ip })).status).toBe(204);

    expect(await rowOf('auth.password_reset', user.id)).toMatchObject({
      actorType: 'teacher',
      actorId: user.id,
      targetType: 'user',
      metadata: {},
      ip,
      userAgent: BROWSER,
    });
  });

  it('auth.signout_all', async () => {
    const user = await teacher();
    const ip = nextIp();

    await signOutAll(user, ip).expect(204);

    expect(await rowOf('auth.signout_all', user.id)).toMatchObject({
      actorType: 'teacher',
      actorId: user.id,
      targetType: 'user',
      metadata: {},
      ip,
      userAgent: BROWSER,
    });
  });

  describe('publishing', () => {
    const publish = async () => {
      const user = await teacher();
      const exam = await createExam(db.prisma, user.id);
      await createQuestion(db.prisma, exam.id, { correct: { value: true } });
      const { mode, ...settings } = { ...DEFAULT_DELIVERY, mode: 'live' };
      const res = await t
        .http()
        .post(`/api/exams/${exam.id}/publish`)
        .set(bearer(user))
        .send({ mode, timeLimitSec: 900, settings })
        .expect(201);
      return { user, exam, sessionId: res.body.session.id as string };
    };

    it('exam.published', async () => {
      const { user, exam } = await publish();

      expect(await rowOf('exam.published', exam.id)).toMatchObject({
        actorType: 'teacher',
        actorId: user.id,
        targetType: 'exam',
        metadata: { versionNo: 1 },
        ip: null,
        userAgent: null,
      });
    });

    it('session.created', async () => {
      const { user, exam, sessionId } = await publish();

      expect(await rowOf('session.created', sessionId)).toMatchObject({
        actorType: 'teacher',
        actorId: user.id,
        targetType: 'session',
        metadata: { examId: exam.id, versionNo: 1, mode: 'live' },
      });
    });
  });

  describe('exam.deleted', () => {
    it('records who deleted the exam', async () => {
      const user = await teacher();
      const exam = await createExam(db.prisma, user.id);

      await deleteExam(user, exam.id).expect(204);

      expect(await rowOf('exam.deleted', exam.id)).toMatchObject({
        actorType: 'teacher',
        actorId: user.id,
        targetType: 'exam',
        metadata: {},
        ip: null,
        userAgent: null,
      });
    });

    it('adds no row when the exam is another teacher’s or in use', async () => {
      const { teacher: owner, exam } = await liveSession();

      await deleteExam(await teacher(), exam.id).expect(404);
      await deleteExam(owner, exam.id).expect(409);

      expect(await rowsOf('exam.deleted', exam.id)).toEqual([]);
    });
  });

  describe('live session commands', () => {
    it('session.started', async () => {
      const { teacher: owner, sessionId, run } = await liveSession();

      await run('session:start');

      expect(await rowOf('session.started', sessionId)).toMatchObject({
        actorType: 'teacher',
        actorId: owner.id,
        targetType: 'session',
        metadata: { attempts: 1, endsAt: expect.any(String) },
      });
    });

    it('session.paused', async () => {
      const { teacher: owner, sessionId, run } = await liveSession();
      await run('session:start');

      await run('session:pause');

      expect(await rowOf('session.paused', sessionId)).toMatchObject({
        actorType: 'teacher',
        actorId: owner.id,
        targetType: 'session',
        metadata: {},
      });
    });

    it('session.resumed', async () => {
      const { teacher: owner, sessionId, run } = await liveSession();
      await run('session:start');
      await run('session:pause');

      await run('session:resume');

      expect(await rowOf('session.resumed', sessionId)).toMatchObject({
        actorType: 'teacher',
        actorId: owner.id,
        targetType: 'session',
        metadata: { pausedMs: expect.any(Number) },
      });
    });

    it('session.ended', async () => {
      const { teacher: owner, sessionId, run } = await liveSession();
      await run('session:start');

      await run('session:end');

      expect(await rowOf('session.ended', sessionId)).toMatchObject({
        actorType: 'teacher',
        actorId: owner.id,
        targetType: 'session',
        metadata: { reason: 'teacher', submitted: 1 },
      });
    });

    it('participant.rejoin_allowed', async () => {
      const { teacher: owner, sessionId, participant, owner: socket } = await liveSession();

      const ack = await emitAck(socket, 'participant:allow-rejoin', {
        sessionId,
        participantId: participant.id,
      });

      expect(ack.ok).toBe(true);
      const row = await rowOf('participant.rejoin_allowed', participant.id);
      expect(row).toMatchObject({
        actorType: 'teacher',
        actorId: owner.id,
        targetType: 'participant',
        metadata: { sessionId, participantId: participant.id, until: expect.any(String) },
      });
      expect(JSON.stringify(row)).not.toContain(participant.name);
    });
  });

  it('attempt.submitted', async () => {
    const { session } = await createExamSession(db.prisma);
    const participant = await createParticipant(db.prisma, session.id);
    const auth = {
      Authorization: `Bearer ${tokens.signStudent({
        participantId: participant.id,
        sessionId: session.id,
        tokenHash: participant.tokenHash,
      })}`,
    };
    const started = await t.http().post('/api/student/attempt/start').set(auth).expect(201);
    const attemptId = studentAttemptSchema.parse(started.body).attempt.id;

    await t
      .http()
      .post('/api/student/attempt/submit')
      .set(auth)
      .send({ submitKey: randomUUID() })
      .expect(200);

    expect(await rowOf('attempt.submitted', attemptId)).toMatchObject({
      actorType: 'student',
      actorId: participant.id,
      targetType: 'attempt',
      metadata: { sessionId: session.id, reason: 'student', score: 0, maxScore: 5 },
      ip: null,
      userAgent: null,
    });
  });

  it('results.exported', async () => {
    const { teacher: owner, session } = await createExamSession(db.prisma, {
      mode: 'live',
      state: 'ended',
      startedAt: new Date(Date.now() - 3_600_000),
      endedAt: new Date(Date.now() - 1_800_000),
    });

    await t.http().get(`/api/sessions/${session.id}/export.xlsx`).set(bearer(owner)).expect(200);

    expect(await rowOf('results.exported', session.id)).toMatchObject({
      actorType: 'teacher',
      actorId: owner.id,
      targetType: 'session',
      metadata: { format: 'xlsx' },
    });
  });

  describe('account.deleted', () => {
    it('records the deletion without who, where or which browser', async () => {
      const user = await teacher();

      await deleteAccount(user).expect(204);

      expect(await rowOf('account.deleted', user.id)).toMatchObject({
        actorType: 'teacher',
        actorId: null,
        targetType: 'user',
        metadata: {},
        ip: null,
        userAgent: null,
      });
    });

    it('clears actor, IP and user agent on the earlier rows, failed sign-ins included', async () => {
      const user = await teacher();
      const other = await teacher();
      await signIn(user.email, WRONG_PASSWORD).expect(401);
      await signIn(user.email).expect(200);
      await signIn(other.email).expect(200);

      await deleteAccount(user).expect(204);

      const rows = await db.prisma.auditLog.findMany({ where: { targetId: user.id } });
      expect(rows.map(({ action }) => action).sort()).toEqual([
        'account.deleted',
        'auth.signin',
        'auth.signin_failed',
      ]);
      for (const row of rows) {
        expect(row).toMatchObject({ actorId: null, ip: null, userAgent: null });
      }
      expect(await db.prisma.auditLog.count({ where: { actorId: user.id } })).toBe(0);
      expect(await rowOf('auth.signin', other.id)).toMatchObject({
        actorId: other.id,
        userAgent: BROWSER,
      });
    });

    it('clears a sign-in that was being saved while the account was deleted', async () => {
      const user = await teacher();
      const audit = t.app.get(AuditService);
      let deletion: Promise<{ status: number }> | undefined;
      // The sign-in holds its row uncommitted until the deletion waits for the account.
      const record = audit.record.bind(audit);
      jest.spyOn(audit, 'record').mockImplementation(async (tx, entry) => {
        await record(tx, entry);
        if (entry.action !== 'auth.signin') return;
        deletion = deleteAccount(user).then((res) => res);
        await untilBlocked();
      });

      await signIn(user.email).expect(200);

      expect((await deletion)?.status).toBe(204);
      expect(await rowOf('auth.signin', user.id)).toMatchObject({
        actorId: null,
        ip: null,
        userAgent: null,
      });
    });

    it('clears a failed sign-in that was being saved while the account was deleted', async () => {
      const user = await teacher();
      const audit = t.app.get(AuditService);
      let deletion: Promise<{ status: number }> | undefined;
      const record = audit.record.bind(audit);
      jest.spyOn(audit, 'record').mockImplementation(async (tx, entry) => {
        await record(tx, entry);
        if (entry.action !== 'auth.signin_failed') return;
        deletion = deleteAccount(user).then((res) => res);
        await untilBlocked();
      });

      await signIn(user.email, WRONG_PASSWORD).expect(401);

      expect((await deletion)?.status).toBe(204);
      expect(await rowOf('auth.signin_failed', user.id)).toMatchObject({
        actorId: null,
        ip: null,
        userAgent: null,
      });
    });

    it('records a failed sign-in as unknown when the account goes during the check', async () => {
      const user = await teacher();
      const ip = nextIp();
      jest.spyOn(t.app.get(PasswordService), 'verify').mockImplementationOnce(async () => {
        await db.prisma.purge((tx) => tx.user.delete({ where: { id: user.id } }));
        return false;
      });

      await signIn(user.email, WRONG_PASSWORD, ip).expect(401);

      const rows = await db.prisma.auditLog.findMany({ where: { ip } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        actorId: null,
        action: 'auth.signin_failed',
        targetId: 'unknown',
      });
    });
  });

  /** Waits until some statement of this database waits for another transaction's lock. */
  async function untilBlocked(): Promise<void> {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const [row] = await db.prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (row && row.n > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('Nothing ever waited for a lock');
  }

  it('never holds an email, a password or a teacher’s name', async () => {
    const address = email();
    const { body } = await signUp(address).expect(201);
    const id = body.user.id as string;
    await signIn(address, WRONG_PASSWORD).expect(401);
    await signIn(email(), WRONG_PASSWORD).expect(401);
    // After the sign-up's verification email.
    await t.emails.waitFor(address);
    expect((await resetPassword(address, { emails: 2 })).status).toBe(204);
    const gone = await teacher();
    await deleteAccount(gone).expect(204);

    expect(await rowsOf('auth.password_reset', id)).toHaveLength(1);
    const everything = JSON.stringify(await db.prisma.auditLog.findMany());
    for (const secret of ['@', PASSWORD, NEW_PASSWORD, WRONG_PASSWORD, NAME]) {
      expect(everything).not.toContain(secret);
    }
  });

  describe('a row and its action are saved together or not at all', () => {
    /** The transaction breaks right after it wrote its audit row. */
    const failAfterRecording = () => {
      const audit = t.app.get(AuditService);
      const record = audit.record.bind(audit);
      return jest.spyOn(audit, 'record').mockImplementation(async (tx, entry) => {
        await record(tx, entry);
        throw new Error('The transaction failed');
      });
    };

    it('a password sign-in', async () => {
      const user = await teacher();
      const spy = failAfterRecording();

      await signIn(user.email).expect(500);

      expect(spy).toHaveBeenCalledTimes(1);
      expect(await signInRowsFor(user.id)).toEqual([]);
      expect(await db.prisma.refreshToken.count({ where: { userId: user.id } })).toBe(0);
    });

    it('a sign-up', async () => {
      const address = email();
      const spy = failAfterRecording();

      await signUp(address).expect(500);

      expect(spy).toHaveBeenCalledTimes(1);
      const userId = spy.mock.calls[0]![1].targetId;
      expect(await signInRowsFor(userId)).toEqual([]);
      expect(await db.prisma.user.count({ where: { email: address } })).toBe(0);
    });

    it('a Google sign-in', async () => {
      const address = email();
      const spy = failAfterRecording();

      const res = await googleSignIn(address);

      expect(res.headers['location']).toBe('/signin?error=google');
      expect(spy).toHaveBeenCalledTimes(1);
      const userId = spy.mock.calls[0]![1].targetId;
      expect(await signInRowsFor(userId)).toEqual([]);
      expect(await db.prisma.user.count({ where: { email: address } })).toBe(0);
    });

    it('a password reset', async () => {
      const user = await teacher();
      const spy = failAfterRecording();

      expect((await resetPassword(user.email)).status).toBe(500);

      expect(spy).toHaveBeenCalledTimes(1);
      expect(await rowsOf('auth.password_reset', user.id)).toEqual([]);
      spy.mockRestore();
      await signIn(user.email).expect(200);
    });

    it('a sign-out everywhere', async () => {
      const user = await teacher();
      const spy = failAfterRecording();

      await signOutAll(user).expect(500);

      expect(spy).toHaveBeenCalledTimes(1);
      expect(await rowsOf('auth.signout_all', user.id)).toEqual([]);
      const stored = await db.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(stored.sessionVersion).toBe(user.sessionVersion);
    });

    it('an exam deletion', async () => {
      const user = await teacher();
      const exam = await createExam(db.prisma, user.id);
      const spy = failAfterRecording();

      await deleteExam(user, exam.id).expect(500);

      expect(spy).toHaveBeenCalledTimes(1);
      expect(await rowsOf('exam.deleted', exam.id)).toEqual([]);
      expect(await db.prisma.exam.count({ where: { id: exam.id } })).toBe(1);
    });

    it('an account deletion', async () => {
      const user = await teacher();
      await signIn(user.email).expect(200);
      const spy = failAfterRecording();

      await deleteAccount(user).expect(500);

      expect(spy).toHaveBeenCalledTimes(1);
      expect(await rowsOf('account.deleted', user.id)).toEqual([]);
      expect(await db.prisma.user.count({ where: { id: user.id } })).toBe(1);
      expect(await rowOf('auth.signin', user.id)).toMatchObject({ actorId: user.id });
    });
  });
});
