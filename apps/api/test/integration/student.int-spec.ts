import { createHash, createHmac, randomUUID } from 'node:crypto';
import {
  type JoinResponse,
  joinResponseSchema,
  studentSessionInfoSchema,
  studentTokenResponseSchema,
} from '@gradify/shared';
import jwt from 'jsonwebtoken';
import type { Prisma } from '../../src/generated/prisma/client';
import { RATE_LIMIT_STORE, type RateLimitStore } from '../../src/lib/redis';
import { TokensService } from '../../src/modules/auth/tokens';
import {
  JOIN_ANOMALY_CONFIG,
  JOIN_ANOMALY_FLAG,
  JOIN_MIN_RESPONSE_MS,
  JOIN_WRONG_CODES_KEY,
} from '../../src/modules/student/join.guard';
import { cookiesOf, createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import {
  createExam,
  createTeacher,
  createVersion,
  createSession as storeSession,
  DEFAULT_SESSION_SETTINGS,
} from '../support/factories';

const HOUR_MS = 3_600_000;
const ANOMALY = { maxWrongCodes: 3, windowMs: 60_000, flagMs: 15 * 60_000 };
const fromNow = (hours: number) => new Date(Date.now() + hours * HOUR_MS);

let lastCode = 100_000;
/** A code no other test uses. */
const nextCode = () => String(++lastCode);

describe('student join', () => {
  let db: TestDatabase;
  let t: TestApp;
  let tokens: TokensService;
  let store: RateLimitStore;

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db, {
      overrides: [
        { provide: JOIN_MIN_RESPONSE_MS, useValue: 0 },
        { provide: JOIN_ANOMALY_CONFIG, useValue: ANOMALY },
      ],
    });
    tokens = t.app.get(TokensService);
    store = t.app.get(RATE_LIMIT_STORE);
  });
  afterAll(async () => {
    await t.close();
    await db.close();
  });

  /** A published exam of 15 questions with one session students can join. */
  const createSession = async (data: Partial<Prisma.ExamSessionUncheckedCreateInput> = {}) => {
    const teacher = await createTeacher(db.prisma, {
      name: 'Dr. Mensah',
      emailVerifiedAt: new Date(),
    });
    const exam = await createExam(db.prisma, teacher.id);
    const version = await createVersion(db.prisma, exam, {
      snapshot: { title: 'Data Structures', instructions: null, timeLimitSec: 1800, questions: [] },
      questionCount: 15,
    });
    return storeSession(db.prisma, version, {
      joinCode: nextCode(),
      timeLimitSec: 1800,
      ...data,
    });
  };

  const lookup = (code: string, client = t.http()) =>
    client.post('/api/student/lookup').send({ code });
  const join = (code: string, name: string, client = t.http()) =>
    client.post('/api/student/join').send({ code, name });
  const joined = async (code: string, name: string, client = t.http()) => {
    const res = await join(code, name, client).expect(201);
    return { res, body: joinResponseSchema.parse(res.body) as JoinResponse };
  };
  const tokenFor = (sessionId: string, client = t.http()) =>
    client.post(`/api/student/sessions/${sessionId}/token`);
  const participantsOf = (sessionId: string) =>
    db.prisma.participant.findMany({ where: { sessionId }, orderBy: { joinedAt: 'asc' } });
  const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
  const seedParticipants = (sessionId: string, count: number) =>
    db.prisma.participant.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        sessionId,
        name: `Seeded ${i}`,
        nameKey: `seeded ${i}`,
        tokenHash: sha256(randomUUID()),
      })),
    });

  describe('POST /api/student/lookup', () => {
    it('describes the exam for the "Exam found" step, and nothing more', async () => {
      const session = await createSession();

      const res = await lookup(
        `${session.joinCode.slice(0, 3)} ${session.joinCode.slice(3)}`,
      ).expect(200);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(studentSessionInfoSchema.parse(res.body)).toEqual({
        sessionId: session.id,
        joinCode: session.joinCode,
        mode: 'live',
        state: 'lobby',
        examTitle: 'Data Structures',
        teacherName: 'Dr. Mensah',
        questionCount: 15,
        timeLimitSec: 1800,
        opensAt: null,
        closesAt: null,
        instructions: null,
        monitoring: 'standard',
      });
      expect(await participantsOf(session.id)).toEqual([]);
    });

    it('refuses a code no open session has', async () => {
      const res = await lookup(nextCode()).expect(404);

      expect(res.body.error.code).toBe('CODE_NOT_FOUND');
    });

    it('refuses a scheduled exam before it opens, saying when and which', async () => {
      const opensAt = fromNow(2);
      const session = await createSession({
        mode: 'scheduled',
        state: 'scheduled',
        opensAt,
        closesAt: fromNow(4),
      });

      const res = await lookup(session.joinCode).expect(409);

      expect(res.body.error).toMatchObject({
        code: 'EXAM_NOT_OPEN',
        details: { opensAt: opensAt.toISOString(), examTitle: 'Data Structures' },
      });
    });

    it('says a session the teacher ended is closed, without counting a wrong code', async () => {
      await store.del(JOIN_ANOMALY_FLAG);
      await store.del(JOIN_WRONG_CODES_KEY);
      const session = await createSession({ state: 'ended', endedAt: fromNow(-1) });

      for (let i = 0; i <= ANOMALY.maxWrongCodes; i++) {
        for (const res of [
          await lookup(session.joinCode).expect(409),
          await join(session.joinCode, 'Aminata Diallo').expect(409),
        ]) {
          expect(res.body.error.code).toBe('EXAM_CLOSED');
        }
      }
      expect(await store.flagTtl(JOIN_ANOMALY_FLAG)).toBeNull();
    });

    it('treats the code of a session that ended more than 24 h ago as unknown', async () => {
      const session = await createSession({ state: 'ended', endedAt: fromNow(-25) });

      const res = await lookup(session.joinCode).expect(404);

      expect(res.body.error.code).toBe('CODE_NOT_FOUND');
    });

    it('lets a student who already joined back in on the same device, even when closed or full', async () => {
      const session = await createSession({ maxStudents: 1 });
      const client = t.http();
      await joined(session.joinCode, 'Aminata Diallo', client);
      await db.prisma.examSession.update({
        where: { id: session.id },
        data: {
          state: 'running',
          startedAt: new Date(),
          endsAt: fromNow(0.5),
          settings: { ...DEFAULT_SESSION_SETTINGS, allowLateJoin: false },
        },
      });

      const res = await lookup(session.joinCode, client).expect(200);

      expect(studentSessionInfoSchema.parse(res.body).sessionId).toBe(session.id);
      // Another browser is still refused.
      expect((await lookup(session.joinCode).expect(409)).body.error.code).toBe('LATE_JOIN_OFF');
    });

    describe('after the exam closed, for a browser that joined it (the score screen in a new tab)', () => {
      /** An open scheduled window that this browser joined, before it closes. */
      const joinedWindow = async () => {
        const session = await createSession({
          mode: 'scheduled',
          state: 'open',
          opensAt: fromNow(-3),
          closesAt: fromNow(1),
        });
        const client = t.http();
        await joined(session.joinCode, 'Aminata Diallo', client);
        return { session, client };
      };

      it('describes a scheduled session whose window has closed, as ended', async () => {
        const { session, client } = await joinedWindow();
        await db.prisma.examSession.update({
          where: { id: session.id },
          data: { closesAt: fromNow(-1) },
        });

        const res = await lookup(session.joinCode, client).expect(200);

        expect(studentSessionInfoSchema.parse(res.body)).toMatchObject({
          sessionId: session.id,
          state: 'ended',
        });
        // Another browser, and joining again, are still refused.
        expect((await lookup(session.joinCode).expect(409)).body.error.code).toBe('EXAM_CLOSED');
        expect(
          (await join(session.joinCode, 'Aminata Diallo', client).expect(409)).body.error.code,
        ).toBe('EXAM_CLOSED');
      });

      it('describes a session that has ended, without counting a wrong code', async () => {
        await store.del(JOIN_ANOMALY_FLAG);
        await store.del(JOIN_WRONG_CODES_KEY);
        const { session, client } = await joinedWindow();
        await db.prisma.examSession.update({
          where: { id: session.id },
          data: {
            state: 'ended',
            endedReason: 'window_closed',
            closesAt: fromNow(-1),
            endedAt: fromNow(-1),
          },
        });

        for (let i = 0; i <= ANOMALY.maxWrongCodes; i++) {
          const res = await lookup(session.joinCode, client).expect(200);
          expect(studentSessionInfoSchema.parse(res.body)).toMatchObject({
            sessionId: session.id,
            state: 'ended',
          });
        }
        expect(await store.flagTtl(JOIN_ANOMALY_FLAG)).toBeNull();
        expect((await lookup(session.joinCode).expect(409)).body.error.code).toBe('EXAM_CLOSED');
        expect(
          (await join(session.joinCode, 'Aminata Diallo', client).expect(409)).body.error.code,
        ).toBe('EXAM_CLOSED');
      });

      it('finds the ended session it joined when a new session has reused the code', async () => {
        const { session: ended, client } = await joinedWindow();
        await db.prisma.examSession.update({
          where: { id: ended.id },
          data: { state: 'ended', endedReason: 'teacher', endedAt: fromNow(-1) },
        });
        const reused = await createSession({ joinCode: ended.joinCode });

        const mine = await lookup(ended.joinCode, client).expect(200);
        const theirs = await lookup(ended.joinCode).expect(200);

        expect(studentSessionInfoSchema.parse(mine.body)).toMatchObject({
          sessionId: ended.id,
          state: 'ended',
        });
        expect(studentSessionInfoSchema.parse(theirs.body)).toMatchObject({
          sessionId: reused.id,
          state: 'lobby',
        });
      });

      it('refuses as before more than 24 h after the session ended', async () => {
        const { session, client } = await joinedWindow();
        await db.prisma.examSession.update({
          where: { id: session.id },
          data: { closesAt: fromNow(-25) },
        });
        const closed = await lookup(session.joinCode, client).expect(409);
        expect(closed.body.error.code).toBe('EXAM_CLOSED');

        await db.prisma.examSession.update({
          where: { id: session.id },
          data: { state: 'ended', endedReason: 'window_closed', endedAt: fromNow(-25) },
        });
        const res = await lookup(session.joinCode, client).expect(404);

        expect(res.body.error.code).toBe('CODE_NOT_FOUND');
      });
    });

    it('opens a full session for a student who may move device, whose name join then checks', async () => {
      const session = await createSession({ maxStudents: 1 });
      const first = await joined(session.joinCode, 'Aminata Diallo');
      const rejoinUntil = (hours: number) =>
        db.prisma.participant.update({
          where: { id: first.body.participant.id },
          data: { rejoinAllowedUntil: fromNow(hours) },
        });
      await rejoinUntil(0.1);

      const res = await lookup(session.joinCode).expect(200);

      expect(studentSessionInfoSchema.parse(res.body).sessionId).toBe(session.id);
      // Newcomers still don't get in because someone else may move device.
      expect((await join(session.joinCode, 'Someone Else').expect(409)).body.error.code).toBe(
        'SESSION_FULL',
      );
      expect(await participantsOf(session.id)).toHaveLength(1);

      await rejoinUntil(-0.01);
      expect((await lookup(session.joinCode).expect(409)).body.error.code).toBe('SESSION_FULL');
    });

    it('stays shut when the student who may move device is in another session', async () => {
      const session = await createSession({ maxStudents: 1 });
      await joined(session.joinCode, 'Aminata Diallo');
      const other = await createSession();
      const elsewhere = await joined(other.joinCode, 'Kofi Mensah');
      await db.prisma.participant.update({
        where: { id: elsewhere.body.participant.id },
        data: { rejoinAllowedUntil: fromNow(0.1) },
      });

      expect((await lookup(session.joinCode).expect(409)).body.error.code).toBe('SESSION_FULL');
    });

    it('refuses a malformed code', async () => {
      const res = await lookup('12345').expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.details).toEqual([
        { path: 'code', message: 'Codes are 6 digits, like 482 913.' },
      ]);
    });
  });

  describe('POST /api/student/join', () => {
    it('joins a live lobby: participant, cookie and student token', async () => {
      const session = await createSession({
        settings: { ...DEFAULT_SESSION_SETTINGS, monitoring: 'strict' },
      });
      const client = t.http('203.0.113.77').set('User-Agent', `Phone ${'x'.repeat(300)}`);

      const { res, body } = await joined(session.joinCode, '  Aminata   Diallo ', client);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(body.participant.name).toBe('Aminata Diallo');
      expect(body.session).toMatchObject({
        sessionId: session.id,
        state: 'lobby',
        monitoring: 'strict',
      });

      const cookie = cookiesOf(res)[`gr_pt_${session.id}`];
      expect(cookie?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(cookie?.attributes).toMatchObject({
        httponly: true,
        samesite: 'Lax',
        path: '/api/student',
        'max-age': String(48 * 3600),
      });
      // APP_URL is http in tests; https turns Secure on.
      expect(cookie?.attributes['secure']).toBeUndefined();

      const claims = jwt.decode(body.accessToken, { complete: true });
      expect(claims?.header.alg).toBe('HS256');
      expect(claims?.payload).toMatchObject({
        sub: body.participant.id,
        sid: session.id,
        typ: 'student',
      });

      const [stored] = await participantsOf(session.id);
      expect(stored).toMatchObject({
        id: body.participant.id,
        name: 'Aminata Diallo',
        nameKey: 'aminata diallo',
        tokenHash: sha256(cookie?.value ?? ''),
        ipHash: createHmac('sha256', t.env.IP_HASH_SECRET).update('203.0.113.77').digest('hex'),
        rejoinAllowedUntil: null,
      });
      expect(stored?.userAgentShort).toHaveLength(120);
    });

    it('refuses a name that breaks the rule', async () => {
      const session = await createSession();

      const res = await join(session.joinCode, 'Student 1').expect(400);

      expect(res.body.error.details).toEqual([
        { path: 'name', message: 'Use letters, spaces, apostrophes, dots or hyphens only.' },
      ]);
      expect(await participantsOf(session.id)).toEqual([]);
    });

    it('refuses a wrong code', async () => {
      const res = await join(nextCode(), 'Aminata Diallo').expect(404);

      expect(res.body.error.code).toBe('CODE_NOT_FOUND');
    });

    it('refuses a scheduled exam that has not opened, saying when it opens', async () => {
      const opensAt = fromNow(2);
      const session = await createSession({
        mode: 'scheduled',
        state: 'scheduled',
        opensAt,
        closesAt: fromNow(4),
      });

      for (const res of [
        await lookup(session.joinCode).expect(409),
        await join(session.joinCode, 'Aminata Diallo').expect(409),
      ]) {
        expect(res.body.error).toMatchObject({
          code: 'EXAM_NOT_OPEN',
          details: { opensAt: opensAt.toISOString(), examTitle: 'Data Structures' },
        });
      }
    });

    it('joins an open scheduled exam with a cookie until it closes plus 24 h', async () => {
      const closesAt = fromNow(2);
      const session = await createSession({
        mode: 'scheduled',
        state: 'scheduled',
        opensAt: fromNow(-1),
        closesAt,
      });

      const { res, body } = await joined(session.joinCode, 'Aminata Diallo');

      expect(body.session).toMatchObject({ state: 'open', closesAt: closesAt.toISOString() });
      const maxAge = Number(cookiesOf(res)[`gr_pt_${session.id}`]?.attributes['max-age']);
      expect(Math.abs(maxAge - 26 * 3600)).toBeLessThan(10);
    });

    it('refuses a scheduled exam whose window has closed', async () => {
      const session = await createSession({
        mode: 'scheduled',
        state: 'open',
        opensAt: fromNow(-3),
        closesAt: fromNow(-1),
      });

      for (const res of [
        await lookup(session.joinCode).expect(409),
        await join(session.joinCode, 'Aminata Diallo').expect(409),
      ]) {
        expect(res.body.error.code).toBe('EXAM_CLOSED');
      }
    });

    it.each(['running', 'paused'] as const)(
      'refuses late joiners of a %s live exam that does not allow them',
      async (state) => {
        const session = await createSession({
          state,
          startedAt: new Date(),
          endsAt: fromNow(0.5),
          pausedAt: state === 'paused' ? new Date() : null,
          settings: { ...DEFAULT_SESSION_SETTINGS, allowLateJoin: false },
        });

        for (const res of [
          await lookup(session.joinCode).expect(409),
          await join(session.joinCode, 'Aminata Diallo').expect(409),
        ]) {
          expect(res.body.error.code).toBe('LATE_JOIN_OFF');
        }
      },
    );

    it('lets late joiners into a running live exam that allows them', async () => {
      const session = await createSession({
        state: 'running',
        startedAt: new Date(),
        endsAt: fromNow(0.5),
      });

      const { body } = await joined(session.joinCode, 'Aminata Diallo');

      expect(body.session.state).toBe('running');
    });

    it('refuses the 151st student', async () => {
      const session = await createSession();
      await seedParticipants(session.id, 149);
      await joined(session.joinCode, 'Student Hundred Fifty');

      for (const res of [
        await lookup(session.joinCode).expect(409),
        await join(session.joinCode, 'One Too Many').expect(409),
      ]) {
        expect(res.body.error).toMatchObject({
          code: 'SESSION_FULL',
          details: { maxStudents: 150 },
        });
      }
      expect(await participantsOf(session.id)).toHaveLength(150);
    });

    it('never lets more students in than the cap, even all at once', async () => {
      const session = await createSession({ maxStudents: 3 });
      const names = ['Ama', 'Kofi', 'Yaw', 'Esi', 'Kwame', 'Abena'];

      const results = await Promise.all(names.map((name) => join(session.joinCode, name)));

      expect(results.map(({ status }) => status).sort()).toEqual([201, 201, 201, 409, 409, 409]);
      expect(
        results.filter(({ status }) => status === 409).map(({ body }) => body.error.code),
      ).toEqual(['SESSION_FULL', 'SESSION_FULL', 'SESSION_FULL']);
      expect(
        results.filter(({ status }) => status === 409).map(({ body }) => body.error.details),
      ).toEqual([{ maxStudents: 3 }, { maxStudents: 3 }, { maxStudents: 3 }]);
      expect(await participantsOf(session.id)).toHaveLength(3);
    });

    it.each(['José Núñez', 'jose nunez', 'JOSÉ  NÚÑEZ', 'Jose\u0301 Nun\u0303ez'])(
      'refuses %j once José Núñez has joined',
      async (name) => {
        const session = await createSession();
        await joined(session.joinCode, 'José Núñez');

        const res = await join(session.joinCode, name).expect(409);

        expect(res.body.error).toEqual({
          code: 'NAME_TAKEN',
          message: 'Someone with this name has already joined. Add your surname or an initial.',
        });
        expect(await participantsOf(session.id)).toHaveLength(1);
      },
    );

    it('lets the same device back in as the same participant', async () => {
      const session = await createSession();
      const client = t.http();
      const first = await joined(session.joinCode, 'Aminata Diallo', client);

      const again = await joined(session.joinCode, 'aminata diallo', client);

      expect(again.body.participant).toEqual(first.body.participant);
      expect(cookiesOf(again.res)[`gr_pt_${session.id}`]?.value).toBe(
        cookiesOf(first.res)[`gr_pt_${session.id}`]?.value,
      );
      expect(await participantsOf(session.id)).toHaveLength(1);
    });

    it('moves the participant to another device while the teacher allows it', async () => {
      const session = await createSession();
      const oldDevice = t.http();
      const first = await joined(session.joinCode, 'Aminata Diallo', oldDevice);
      await db.prisma.participant.update({
        where: { id: first.body.participant.id },
        data: { rejoinAllowedUntil: fromNow(0.1) },
      });

      const moved = await joined(session.joinCode, 'Aminata Diallo');

      expect(moved.body.participant.id).toBe(first.body.participant.id);
      const [stored] = await participantsOf(session.id);
      expect(stored?.tokenHash).toBe(
        sha256(cookiesOf(moved.res)[`gr_pt_${session.id}`]?.value ?? ''),
      );
      expect(stored?.rejoinAllowedUntil).toBeNull();
      // The old device's cookie no longer works, and the window is used up.
      expect((await tokenFor(session.id, oldDevice).expect(401)).body.error.code).toBe(
        'UNAUTHENTICATED',
      );
      expect((await join(session.joinCode, 'Aminata Diallo').expect(409)).body.error.code).toBe(
        'NAME_TAKEN',
      );
    });

    it('lets a student move device even when late joining is off', async () => {
      const session = await createSession({
        state: 'running',
        startedAt: new Date(),
        endsAt: fromNow(0.5),
        maxStudents: 1,
        settings: { ...DEFAULT_SESSION_SETTINGS, allowLateJoin: false },
      });
      const participant = await db.prisma.participant.create({
        data: {
          sessionId: session.id,
          name: 'Aminata Diallo',
          nameKey: 'aminata diallo',
          tokenHash: sha256(randomUUID()),
          rejoinAllowedUntil: fromNow(0.1),
        },
      });

      // The new device has no cookie yet: lookup lets it through to the name step.
      await lookup(session.joinCode).expect(200);
      // A name that isn't the student's is still refused.
      expect((await join(session.joinCode, 'Someone Else').expect(409)).body.error.code).toBe(
        'LATE_JOIN_OFF',
      );
      const { body } = await joined(session.joinCode, 'Aminata Diallo');

      expect(body.participant.id).toBe(participant.id);
      // The window is used up, so the session is shut again.
      expect((await lookup(session.joinCode).expect(409)).body.error.code).toBe('LATE_JOIN_OFF');
    });

    it('closes the window when the student joins again on the device they had', async () => {
      const session = await createSession();
      const client = t.http();
      const first = await joined(session.joinCode, 'Aminata Diallo', client);
      await db.prisma.participant.update({
        where: { id: first.body.participant.id },
        data: { rejoinAllowedUntil: fromNow(0.1) },
      });
      const windowOf = async () => (await participantsOf(session.id))[0]?.rejoinAllowedUntil;

      // A token refresh (any open tab does it) leaves the window open.
      await tokenFor(session.id, client).expect(200);
      expect(await windowOf()).not.toBeNull();

      await joined(session.joinCode, 'Aminata Diallo', client);

      expect(await windowOf()).toBeNull();
      expect((await join(session.joinCode, 'Aminata Diallo').expect(409)).body.error.code).toBe(
        'NAME_TAKEN',
      );
    });

    it('refuses to move device once the window has passed', async () => {
      const session = await createSession();
      const first = await joined(session.joinCode, 'Aminata Diallo');
      await db.prisma.participant.update({
        where: { id: first.body.participant.id },
        data: { rejoinAllowedUntil: fromNow(-0.01) },
      });

      const res = await join(session.joinCode, 'Aminata Diallo').expect(409);

      expect(res.body.error.code).toBe('NAME_TAKEN');
    });

    it('never logs student names', async () => {
      const session = await createSession();
      await joined(session.joinCode, 'Zainab Unloggable');
      await join(session.joinCode, 'Zainab Unloggable').expect(409);

      expect(JSON.stringify(t.logs())).not.toContain('Unloggable');
    });
  });

  describe('POST /api/student/sessions/:id/token', () => {
    it('issues a new student token from the participant cookie', async () => {
      const session = await createSession();
      const client = t.http();
      const { body: joinedBody } = await joined(session.joinCode, 'Aminata Diallo', client);

      const res = await tokenFor(session.id, client).expect(200);

      expect(res.headers['cache-control']).toBe('no-store');
      const { accessToken } = studentTokenResponseSchema.parse(res.body);
      expect(tokens.verifyStudent(accessToken)).toMatchObject({
        participantId: joinedBody.participant.id,
        sessionId: session.id,
      });
    });

    it('refuses a request without the cookie', async () => {
      const session = await createSession();

      const res = await tokenFor(session.id).expect(401);

      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('refuses the cookie of another session', async () => {
      const a = await createSession();
      const b = await createSession();
      const client = t.http();
      const { res } = await joined(a.joinCode, 'Aminata Diallo', client);
      const raw = cookiesOf(res)[`gr_pt_${a.id}`]?.value ?? '';

      await tokenFor(b.id, client).set('Cookie', `gr_pt_${b.id}=${raw}`).expect(401);
    });

    it('refuses once the session ended more than 24 h ago', async () => {
      const session = await createSession();
      const client = t.http();
      await joined(session.joinCode, 'Aminata Diallo', client);
      await db.prisma.examSession.update({
        where: { id: session.id },
        data: { state: 'ended', endedAt: fromNow(-25), endedReason: 'teacher' },
      });

      await tokenFor(session.id, client).expect(401);
    });

    it('refuses a malformed session id', async () => {
      await tokenFor('not-a-uuid').expect(400);
    });
  });

  describe('code guessing', () => {
    it('allows 10 lookups and joins a minute per IP, then answers 429 with Retry-After', async () => {
      const session = await createSession();
      const ip = '203.0.113.200';
      for (let i = 0; i < 5; i++) {
        await lookup(nextCode(), t.http(ip));
        await join(session.joinCode, `Guesser ${'abcde'[i]}`, t.http(ip));
      }

      const res = await lookup(session.joinCode, t.http(ip)).expect(429);

      expect(res.body.error.code).toBe('RATE_LIMITED');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      await join(session.joinCode, 'Guesser f', t.http(ip)).expect(429);
      await lookup(session.joinCode, t.http('203.0.113.201')).expect(200);
    });

    it('counts malformed requests too', async () => {
      const ip = '203.0.113.202';
      for (let i = 0; i < 10; i++) await lookup('nope', t.http(ip)).expect(400);

      await lookup('nope', t.http(ip)).expect(429);
    });

    it('flags join when too many wrong codes arrive from all IPs', async () => {
      await store.del(JOIN_ANOMALY_FLAG);
      await store.del(JOIN_WRONG_CODES_KEY);
      for (let i = 0; i < ANOMALY.maxWrongCodes; i++) await lookup(nextCode()).expect(404);
      expect(await store.flagTtl(JOIN_ANOMALY_FLAG)).toBeNull();

      await join(nextCode(), 'Aminata Diallo').expect(404);

      expect(await store.flagTtl(JOIN_ANOMALY_FLAG)).toBeGreaterThan(14 * 60_000);
      const alarm = t
        .logs()
        .find((line) => line['security'] === true && /join/i.test(String(line['msg'])));
      expect(alarm).toMatchObject({ level: 40 });
      expect(JSON.stringify(alarm)).not.toMatch(/203\.0\.113|198\.51|Aminata/);
    });
  });

  describe('student tokens', () => {
    it('are refused on teacher routes', async () => {
      const session = await createSession();
      const { body } = await joined(session.joinCode, 'Aminata Diallo');

      const res = await t
        .http()
        .get('/api/exams')
        .set('Authorization', `Bearer ${body.accessToken}`)
        .expect(401);

      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });
  });
});
