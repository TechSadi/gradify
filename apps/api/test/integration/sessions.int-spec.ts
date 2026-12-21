import { randomUUID } from 'node:crypto';
import {
  DEFAULT_DELIVERY,
  publishResultSchema,
  SESSION_LIST_PAST_LIMIT,
  type SessionListDTO,
  sessionListSchema,
} from '@gradify/shared';
import type { Prisma } from '../../src/generated/prisma/client';
import { TokensService } from '../../src/modules/auth/tokens';
import { SessionCommandsService } from '../../src/modules/live/sessionCommands.service';
import { DeadlineScheduler } from '../../src/realtime/deadlineScheduler';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import {
  createAttempt,
  createExam,
  createExamSession,
  createParticipant,
  createQuestion,
  createSession,
  createTeacher,
  createVersion,
  DEFAULT_SESSION_SETTINGS,
} from '../support/factories';
import { closeSockets, connectSocket, emitAck, listenTestApp, waitFor } from '../support/socket';

const HOUR_MS = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms);
const LIVE = { mode: 'live', opensAt: null, closesAt: null } as const;
const { mode: _mode, ...CHOICES } = DEFAULT_DELIVERY;

describe('sessions (GET /api/sessions, POST /api/sessions/:id/duplicate)', () => {
  let db: TestDatabase;
  let t: TestApp;
  let tokens: TokensService;
  let url: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db);
    tokens = t.app.get(TokensService);
    url = await listenTestApp(t);
  });
  afterEach(() => closeSockets());
  afterAll(async () => {
    closeSockets();
    await t.close();
    await db.close();
  });

  type Teacher = { id: string; sessionVersion: number };
  const auth = (teacher: Teacher) => ({
    Authorization: `Bearer ${tokens.signAccess(teacher)}`,
  });

  /** A verified teacher with one published exam (version 1) and their list. */
  const setup = async () => {
    const teacher = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });
    const exam = await createExam(db.prisma, teacher.id, {
      title: 'Data Structures',
      course: 'CS 201',
      status: 'published',
    });
    const version = await createVersion(db.prisma, exam);
    await db.prisma.exam.update({ where: { id: exam.id }, data: { currentVersionId: version.id } });
    const session = (data: Partial<Prisma.ExamSessionUncheckedCreateInput> = {}) =>
      createSession(db.prisma, version, data);
    const list = async (): Promise<SessionListDTO> => {
      const res = await t.http().get('/api/sessions').set(auth(teacher)).expect(200);
      expect(res.headers['cache-control']).toBe('no-store');
      return sessionListSchema.parse(res.body);
    };
    const duplicate = (id: string, as = teacher) =>
      t.http().post(`/api/sessions/${id}/duplicate`).set(auth(as));
    return { teacher, exam, version, session, list, duplicate };
  };

  describe('GET /api/sessions', () => {
    it('is empty for a new teacher, whatever others have', async () => {
      const other = await setup();
      await other.session();
      const { list } = await setup();

      const body = await list();

      expect(body.sessions).toEqual([]);
      expect(Math.abs(body.serverNow - Date.now())).toBeLessThan(5_000);
    });

    it('lists my sessions with the state at now, the exam and the counts', async () => {
      const { exam, session, list } = await setup();
      const lobby = await session();
      const running = await session({
        state: 'running',
        startedAt: ago(60_000),
        endsAt: new Date(Date.now() + HOUR_MS),
      });
      const opened = await session({
        mode: 'scheduled',
        state: 'scheduled',
        opensAt: ago(HOUR_MS),
        closesAt: new Date(Date.now() + HOUR_MS),
      });
      const upcoming = await session({
        mode: 'scheduled',
        state: 'scheduled',
        opensAt: new Date(Date.now() + HOUR_MS),
        closesAt: new Date(Date.now() + 2 * HOUR_MS),
      });
      // Stored open, but its window has closed: ended, and its code is gone.
      const closed = await session({
        mode: 'scheduled',
        state: 'open',
        opensAt: ago(2 * HOUR_MS),
        closesAt: ago(1),
      });
      const ended = await session({ state: 'ended', endedAt: ago(HOUR_MS) });
      await createParticipant(db.prisma, running.id);
      await createAttempt(db.prisma, running);
      await createAttempt(db.prisma, running, { status: 'submitted', submittedAt: new Date() });
      await createAttempt(db.prisma, ended, { status: 'submitted', submittedAt: ago(HOUR_MS) });

      const { sessions } = await list();
      const byId = new Map(sessions.map((item) => [item.id, item]));

      expect(sessions).toHaveLength(6);
      expect(byId.get(lobby.id)).toMatchObject({
        state: 'lobby',
        joinCode: lobby.joinCode,
        examId: exam.id,
        examTitle: 'Data Structures',
        course: 'CS 201',
        joinedCount: 0,
        submittedCount: 0,
      });
      expect(byId.get(running.id)).toMatchObject({
        state: 'running',
        joinedCount: 3,
        submittedCount: 1,
        startedAt: running.startedAt?.toISOString(),
        endsAt: running.endsAt?.toISOString(),
      });
      expect(byId.get(opened.id)?.state).toBe('open');
      expect(byId.get(upcoming.id)?.state).toBe('scheduled');
      expect(byId.get(closed.id)).toMatchObject({ state: 'ended', joinCode: null });
      expect(byId.get(ended.id)).toMatchObject({
        state: 'ended',
        joinCode: null,
        joinedCount: 1,
        submittedCount: 1,
        endedAt: ended.endedAt?.toISOString(),
      });
    });

    it(`lists every session not ended and the latest ${SESSION_LIST_PAST_LIMIT} ended ones`, async () => {
      const { session, list } = await setup();
      const live = await session();
      const ended = [];
      for (let i = 0; i <= SESSION_LIST_PAST_LIMIT; i++) {
        ended.push(await session({ state: 'ended', endedAt: ago((i + 1) * 60_000) }));
      }

      const { sessions } = await list();

      const past = sessions.filter(({ state }) => state === 'ended');
      expect(past).toHaveLength(SESSION_LIST_PAST_LIMIT);
      expect(past.map(({ id }) => id)).toEqual(
        ended.slice(0, SESSION_LIST_PAST_LIMIT).map(({ id }) => id),
      );
      expect(sessions.some(({ id }) => id === live.id)).toBe(true);
    });

    it('needs a signed-in teacher', async () => {
      const res = await t.http().get('/api/sessions').expect(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });
  });

  describe('POST /api/sessions/:id/duplicate', () => {
    it('runs a live session again: a new lobby on the latest version, settings copied', async () => {
      const { teacher, exam, version, session, duplicate } = await setup();
      const settings = { ...DEFAULT_SESSION_SETTINGS, shuffleOptions: false, monitoring: 'off' };
      const source = await session({
        state: 'ended',
        endedAt: ago(HOUR_MS),
        timeLimitSec: 1200,
        maxStudents: 40,
        settings,
      });
      const latest = await createVersion(db.prisma, exam, { versionNo: 2 });
      await db.prisma.exam.update({
        where: { id: exam.id },
        data: { currentVersionId: latest.id },
      });

      const res = await duplicate(source.id).expect(201);

      expect(res.headers['cache-control']).toBe('no-store');
      const body = publishResultSchema.parse(res.body);
      expect(body.session).toMatchObject({
        examId: exam.id,
        versionNo: 2,
        mode: 'live',
        state: 'lobby',
        opensAt: null,
        closesAt: null,
        timeLimitSec: 1200,
        maxStudents: 40,
        settings,
      });
      expect(body.session.id).not.toBe(source.id);
      expect(body.joinUrl).toBe(`http://localhost:3000/j/${body.session.joinCode}`);
      expect(body.qrSvg).toMatch(/^<svg/);

      const stored = await db.prisma.examSession.findUniqueOrThrow({
        where: { id: body.session.id },
      });
      expect(stored).toMatchObject({ ownerId: teacher.id, versionId: latest.id, state: 'lobby' });
      expect(version.id).not.toBe(latest.id);
      expect(
        await db.prisma.auditLog.findMany({
          where: { targetId: body.session.id },
          select: { action: true, actorType: true, actorId: true, metadata: true },
        }),
      ).toEqual([
        {
          action: 'session.created',
          actorType: 'teacher',
          actorId: teacher.id,
          metadata: { examId: exam.id, versionNo: 2, mode: 'live', duplicatedFrom: source.id },
        },
      ]);
    });

    it('gives the new session a code of its own while the source is still live', async () => {
      const { session, duplicate } = await setup();
      const source = await session();

      const body = publishResultSchema.parse((await duplicate(source.id).expect(201)).body);

      expect(body.session.joinCode).not.toBe(source.joinCode);
    });

    it('refuses a scheduled session: it needs a new window', async () => {
      const { exam, session, duplicate } = await setup();
      const source = await session({
        mode: 'scheduled',
        state: 'ended',
        opensAt: ago(3 * HOUR_MS),
        closesAt: ago(HOUR_MS),
        endedAt: ago(HOUR_MS),
      });

      const res = await duplicate(source.id).expect(409);

      expect(res.body.error).toEqual({
        code: 'INVALID_TRANSITION',
        message: 'Pick a new window to run a scheduled exam again.',
      });
      expect(await db.prisma.examSession.count({ where: { examId: exam.id } })).toBe(1);
    });

    it('refuses an exam without a published version', async () => {
      const { exam, session, duplicate } = await setup();
      const source = await session({ state: 'ended', endedAt: ago(HOUR_MS) });
      await db.prisma.exam.update({ where: { id: exam.id }, data: { currentVersionId: null } });

      const res = await duplicate(source.id).expect(409);

      expect(res.body.error.code).toBe('INVALID_TRANSITION');
      expect(await db.prisma.examSession.count({ where: { examId: exam.id } })).toBe(1);
    });

    it('hides another teacher’s session, and a session that doesn’t exist', async () => {
      const a = await setup();
      const b = await setup();
      const source = await b.session({ state: 'ended', endedAt: ago(HOUR_MS) });

      const res = await a.duplicate(source.id).expect(404);

      expect(res.body.error).toEqual({ code: 'NOT_FOUND', message: 'We couldn’t find that.' });
      await a.duplicate(randomUUID()).expect(404);
      expect(await db.prisma.examSession.count({ where: { examId: b.exam.id } })).toBe(1);
    });

    it('refuses an id that is not a UUID', async () => {
      const { duplicate } = await setup();
      const res = await duplicate('42').expect(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('shares the publish limit: 30 an hour per teacher', async () => {
      const { teacher, exam, session, duplicate } = await setup();
      const other = await setup();
      const source = await session({ state: 'ended', endedAt: ago(HOUR_MS) });
      for (let i = 0; i < 30; i++) await duplicate(source.id).expect(201);

      const res = await duplicate(source.id).expect(429);

      expect(res.body.error.code).toBe('RATE_LIMITED');
      const publish = await t
        .http()
        .post(`/api/exams/${exam.id}/publish`)
        .set(auth(teacher))
        .send({ mode: 'live', timeLimitSec: 900, settings: CHOICES });
      expect(publish.status).toBe(429);
      const otherSource = await other.session({ state: 'ended', endedAt: ago(HOUR_MS) });
      await other.duplicate(otherSource.id).expect(201);
    });
  });

  describe('sessions:changed', () => {
    const teacherSocket = (teacher: Teacher) => connectSocket(url, tokens.signAccess(teacher));

    it('reaches the owner on publish, and no other teacher', async () => {
      const teacher = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });
      const exam = await createExam(db.prisma, teacher.id);
      await createQuestion(db.prisma, exam.id, { correct: { value: true } });
      const owner = await teacherSocket(teacher);
      const stranger = await teacherSocket(
        await createTeacher(db.prisma, { emailVerifiedAt: new Date() }),
      );
      const strangerHeard: unknown[] = [];
      stranger.on('sessions:changed', (payload) => strangerHeard.push(payload));
      const heard = waitFor(owner, 'sessions:changed');

      const res = await t
        .http()
        .post(`/api/exams/${exam.id}/publish`)
        .set(auth(teacher))
        .send({ mode: 'live', timeLimitSec: 900, settings: CHOICES })
        .expect(201);

      expect(await heard).toEqual({ sessionId: res.body.session.id });
      expect(strangerHeard).toEqual([]);
    });

    it('reaches the owner on start and end of a live session', async () => {
      const { teacher, session } = await createExamSession(db.prisma, {
        ...LIVE,
        state: 'lobby',
      });
      const owner = await teacherSocket(teacher);
      const participant = await createParticipant(db.prisma, session.id);
      await connectSocket(
        url,
        tokens.signStudent({
          participantId: participant.id,
          sessionId: session.id,
          tokenHash: participant.tokenHash,
        }),
      );

      const started = waitFor(owner, 'sessions:changed');
      const startAck = await emitAck(owner, 'session:start', { sessionId: session.id });
      expect(startAck.ok).toBe(true);
      expect(await started).toEqual({ sessionId: session.id });

      const ended = waitFor(owner, 'sessions:changed');
      const endAck = await emitAck(owner, 'session:end', { sessionId: session.id });
      expect(endAck.ok).toBe(true);
      expect(await ended).toEqual({ sessionId: session.id });
    });

    it('reaches the owner when the live end timer ends a session', async () => {
      const { teacher, session } = await createExamSession(db.prisma, {
        ...LIVE,
        state: 'running',
        startedAt: ago(HOUR_MS),
        endsAt: ago(1_000),
        settings: { ...DEFAULT_SESSION_SETTINGS, graceSec: 0 },
      });
      const owner = await teacherSocket(teacher);
      const heard = waitFor(owner, 'sessions:changed');

      t.app.get(DeadlineScheduler).armSessionEnd(session.id, Date.now());

      expect(await heard).toEqual({ sessionId: session.id });
    });

    it('reaches the owner when a scheduled window closes', async () => {
      const { teacher, session } = await createExamSession(db.prisma, {
        opensAt: ago(2 * HOUR_MS),
        closesAt: ago(1),
        state: 'open',
      });
      const owner = await teacherSocket(teacher);
      const heard = waitFor(owner, 'sessions:changed');

      expect(await t.app.get(SessionCommandsService).closeWindow(session.id)).toBe(true);

      expect(await heard).toEqual({ sessionId: session.id });
    });

    it('reaches the owner on duplicate, with the new session', async () => {
      const { teacher, session } = await createExamSession(db.prisma, {
        ...LIVE,
        state: 'ended',
        endedAt: ago(HOUR_MS),
      });
      await db.prisma.exam.update({
        where: { id: session.examId },
        data: { currentVersionId: session.versionId },
      });
      const owner = await teacherSocket(teacher);
      const heard = waitFor(owner, 'sessions:changed');

      const res = await t
        .http()
        .post(`/api/sessions/${session.id}/duplicate`)
        .set(auth(teacher))
        .expect(201);

      expect(await heard).toEqual({ sessionId: res.body.session.id });
    });
  });
});
