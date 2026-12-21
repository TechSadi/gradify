import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  ERROR_MESSAGES,
  type JoinResponse,
  joinResponseSchema,
  REJOIN_RATE_LIMIT,
  REJOIN_WINDOW_MIN,
  ROSTER_BATCH_MS,
  SESSION_END_ACK_TIMEOUT_MS,
  studentAttemptSchema,
} from '@gradify/shared';
import type { Prisma } from '../../src/generated/prisma/client';
import { TokensService } from '../../src/modules/auth/tokens';
import { JOIN_MIN_RESPONSE_MS } from '../../src/modules/student/join.guard';
import { DeadlineScheduler } from '../../src/realtime/deadlineScheduler';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import {
  createExamSession,
  createParticipant,
  createTeacher,
  DEFAULT_SESSION_SETTINGS,
} from '../support/factories';
import {
  type ClientSocket,
  closeSockets,
  connectSocket,
  emitAck,
  handshakeError,
  listenTestApp,
  record,
  waitFor,
} from '../support/socket';

/** Slack for the event loop and the database on a slow CI machine. */
const MARGIN_MS = 500;
const NO_GRACE = { ...DEFAULT_SESSION_SETTINGS, graceSec: 0 };

const refused = (code: keyof typeof ERROR_MESSAGES) => ({
  ok: false,
  error: { code, message: ERROR_MESSAGES[code] },
});

/** The data of a successful ack, or a failure naming the refusal. */
function okData<T>(ack: { ok: true; data: T } | { ok: false; error: { code: string } }): T {
  if (!ack.ok) throw new Error(`Refused: ${ack.error.code}`);
  return ack.data;
}

describe('live session commands (start, pause, resume, end)', () => {
  let db: TestDatabase;
  let t: TestApp;
  let tokens: TokensService;
  let url: string;
  /**
   * Moves the server's clock (Date.now) forward; reset after each test. Kept under 45 s: the
   * Socket.IO client reads the same clock and would take a bigger jump for a ping timeout.
   */
  let offsetMs = 0;
  const realNow = Date.now.bind(Date);

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db, { overrides: [{ provide: JOIN_MIN_RESPONSE_MS, useValue: 0 }] });
    tokens = t.app.get(TokensService);
    url = await listenTestApp(t);
  });
  beforeEach(() => {
    offsetMs = 0;
    jest.spyOn(Date, 'now').mockImplementation(() => realNow() + offsetMs);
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

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  /** A live session in its lobby and its owner's socket, watching the live view. */
  const liveLobby = async (data: Partial<Prisma.ExamSessionUncheckedCreateInput> = {}) => {
    const exam = await createExamSession(db.prisma, {
      mode: 'live',
      state: 'lobby',
      opensAt: null,
      closesAt: null,
      ...data,
    });
    const owner = await connectSocket(url, tokens.signAccess(exam.teacher));
    okData(await emitAck(owner, 'live:watch', { sessionId: exam.session.id }));
    return { ...exam, sessionId: exam.session.id, owner };
  };

  /** A participant of the session and their token; `online` opens their socket. */
  const student = async (sessionId: string) => {
    const participant = await createParticipant(db.prisma, sessionId);
    const token = tokens.signStudent({
      participantId: participant.id,
      sessionId,
      tokenHash: participant.tokenHash,
    });
    return { participant, token };
  };
  const onlineStudent = async (sessionId: string) => {
    const joined = await student(sessionId);
    const socket = await connectSocket(url, joined.token);
    return { ...joined, socket };
  };

  type Command = 'session:start' | 'session:pause' | 'session:resume' | 'session:end';
  const command = <E extends Command>(socket: ClientSocket, event: E, sessionId: string) =>
    emitAck(socket, event, { sessionId });

  const attemptsOf = (sessionId: string) =>
    db.prisma.attempt.findMany({ where: { sessionId }, orderBy: { id: 'asc' } });
  const sessionOf = (sessionId: string) =>
    db.prisma.examSession.findUniqueOrThrow({ where: { id: sessionId } });
  const readAttempt = async (token: string) =>
    studentAttemptSchema.parse((await t.http().get('/api/student/attempt').set(auth(token))).body);

  /**
   * The shortest time limit is a minute, so a test brings `endsAt` (and the open deadlines) to
   * `ms` from now and arms the end timer as Start would have. `session:start` arming it is
   * checked on its own.
   */
  const endIn = async (sessionId: string, ms: number) => {
    const endsAt = new Date(Date.now() + ms);
    await db.prisma.examSession.update({ where: { id: sessionId }, data: { endsAt } });
    await db.prisma.attempt.updateMany({
      where: { sessionId, status: 'in_progress' },
      data: { deadlineAt: endsAt },
    });
    t.app.get(DeadlineScheduler).armSessionEnd(sessionId, endsAt.getTime());
    return endsAt.getTime();
  };

  /**
   * Lets `sec` seconds pass for one session by moving its stored times back, so a test can span
   * minutes without moving the clock the sockets read.
   */
  const pass = async (sessionId: string, sec: number) => {
    await db.prisma.$executeRaw`
      UPDATE exam_sessions
      SET started_at = started_at - ${sec} * interval '1 second',
          ends_at = ends_at - ${sec} * interval '1 second',
          paused_at = paused_at - ${sec} * interval '1 second'
      WHERE id = ${sessionId}::uuid`;
    await db.prisma.$executeRaw`
      UPDATE attempts
      SET started_at = started_at - ${sec} * interval '1 second',
          deadline_at = deadline_at - ${sec} * interval '1 second'
      WHERE session_id = ${sessionId}::uuid`;
  };

  const submit = (token: string) =>
    t.http().post('/api/student/attempt/submit').set(auth(token)).send({ submitKey: randomUUID() });

  /** A running live session with `count` students online, each with their attempt. */
  const running = async (
    count: number,
    data: Partial<Prisma.ExamSessionUncheckedCreateInput> = {},
  ) => {
    const lobby = await liveLobby(data);
    const students = [];
    for (let i = 0; i < count; i++) students.push(await onlineStudent(lobby.sessionId));
    const started = okData(await command(lobby.owner, 'session:start', lobby.sessionId));
    const attempts = await attemptsOf(lobby.sessionId);
    const attemptOf = (participantId: string) => {
      const found = attempts.find((attempt) => attempt.participantId === participantId);
      if (!found) throw new Error('No attempt');
      return found;
    };
    return {
      ...lobby,
      started,
      students: students.map((s) => ({ ...s, attemptId: attemptOf(s.participant.id).id })),
    };
  };

  describe('session:start', () => {
    it('starts the exam for every student present, with one shared deadline', async () => {
      const { sessionId, owner, teacher } = await liveLobby({ timeLimitSec: 600 });
      const ana = await onlineStudent(sessionId);
      const ben = await onlineStudent(sessionId);
      const away = await student(sessionId); // Joined, but no socket: not present.
      const studentHeard = waitFor(ana.socket, 'session:started');
      const teacherHeard = waitFor(owner, 'session:started');
      const before = Date.now();

      const ack = okData(await command(owner, 'session:start', sessionId));

      expect(ack.endsAt - ack.serverNow).toBe(600_000);
      expect(ack.serverNow).toBeGreaterThanOrEqual(before);
      const expected = { sessionId, endsAt: ack.endsAt, serverNow: ack.serverNow };
      expect(await studentHeard).toEqual(expected);
      expect(await teacherHeard).toEqual(expected);

      const session = await sessionOf(sessionId);
      expect(session).toMatchObject({ state: 'running', pausedAt: null });
      expect(session.startedAt?.getTime()).toBe(ack.serverNow);
      expect(session.endsAt?.getTime()).toBe(ack.endsAt);

      const attempts = await attemptsOf(sessionId);
      expect(attempts.map(({ participantId }) => participantId).sort()).toEqual(
        [ana.participant.id, ben.participant.id].sort(),
      );
      for (const attempt of attempts) {
        expect(attempt.status).toBe('in_progress');
        expect(attempt.startedAt?.getTime()).toBe(ack.serverNow);
        expect(attempt.deadlineAt?.getTime()).toBe(ack.endsAt);
        expect((attempt.questionOrder as string[]).length).toBe(3);
      }
      expect(attempts.some(({ participantId }) => participantId === away.participant.id)).toBe(
        false,
      );

      const period = new Date(ack.serverNow).toISOString().slice(0, 7);
      const usage = await db.prisma.usageCounter.findUnique({
        where: { userId_period: { userId: teacher.id, period } },
      });
      expect(usage?.attempts).toBe(2);
      expect(
        await db.prisma.auditLog.findMany({
          where: { targetId: sessionId, action: 'session.started' },
          select: { actorType: true, actorId: true },
        }),
      ).toEqual([{ actorType: 'teacher', actorId: teacher.id }]);

      // The student loads their attempt and goes to the exam.
      const body = await readAttempt(ana.token);
      expect(body.attempt.deadlineAt).toBe(ack.endsAt);
      expect(body.session).toEqual({ state: 'running', pausedAt: null });
    });

    it('answers a second start with INVALID_TRANSITION: no new attempts, no second broadcast', async () => {
      const { sessionId, owner } = await liveLobby();
      const ana = await onlineStudent(sessionId);
      await onlineStudent(sessionId);
      const heard = record(ana.socket, 'session:started');
      const first = okData(await command(owner, 'session:start', sessionId));

      expect(await command(owner, 'session:start', sessionId)).toEqual(
        refused('INVALID_TRANSITION'),
      );
      await sleep(MARGIN_MS);

      expect(await attemptsOf(sessionId)).toHaveLength(2);
      expect(heard).toHaveLength(1);
      expect((await sessionOf(sessionId)).endsAt?.getTime()).toBe(first.endsAt);
    });

    it('lets exactly one of two starts at once through', async () => {
      const { sessionId, owner } = await liveLobby();
      const ana = await onlineStudent(sessionId);
      await onlineStudent(sessionId);
      await onlineStudent(sessionId);
      const heard = record(ana.socket, 'session:started');

      const acks = await Promise.all([
        command(owner, 'session:start', sessionId),
        command(owner, 'session:start', sessionId),
      ]);
      await sleep(MARGIN_MS);

      expect(acks.filter(({ ok }) => ok)).toHaveLength(1);
      expect(acks.filter(({ ok }) => !ok)).toEqual([refused('INVALID_TRANSITION')]);
      expect(await attemptsOf(sessionId)).toHaveLength(3);
      expect(heard).toHaveLength(1);
    });

    it('refuses with NO_STUDENTS when nobody has joined, and stays in the lobby', async () => {
      const { sessionId, owner } = await liveLobby();

      expect(await command(owner, 'session:start', sessionId)).toEqual(refused('NO_STUDENTS'));

      expect((await sessionOf(sessionId)).state).toBe('lobby');
      expect(await attemptsOf(sessionId)).toEqual([]);
    });

    it('refuses with NO_STUDENTS_CONNECTED when all who joined are gone, and stays in the lobby', async () => {
      const { sessionId, owner } = await liveLobby();
      await student(sessionId); // Joined, but no socket: disconnected.
      await student(sessionId);

      expect(await command(owner, 'session:start', sessionId)).toEqual(
        refused('NO_STUDENTS_CONNECTED'),
      );

      expect((await sessionOf(sessionId)).state).toBe('lobby');
      expect(await attemptsOf(sessionId)).toEqual([]);
    });

    it('cannot start a scheduled session', async () => {
      const exam = await createExamSession(db.prisma);
      const owner = await connectSocket(url, tokens.signAccess(exam.teacher));
      await onlineStudent(exam.session.id);

      expect(await command(owner, 'session:start', exam.session.id)).toEqual(
        refused('INVALID_TRANSITION'),
      );
      expect((await sessionOf(exam.session.id)).state).toBe('scheduled');
    });

    it('refuses pause and resume from the lobby', async () => {
      const { sessionId, owner } = await liveLobby();

      expect(await command(owner, 'session:pause', sessionId)).toEqual(
        refused('INVALID_TRANSITION'),
      );
      expect(await command(owner, 'session:resume', sessionId)).toEqual(
        refused('INVALID_TRANSITION'),
      );
    });
  });

  describe('ownership', () => {
    it.each(['session:start', 'session:pause', 'session:resume', 'session:end'] as const)(
      '%s answers NOT_FOUND to another teacher and changes nothing',
      async (event) => {
        const { sessionId } = await liveLobby();
        await onlineStudent(sessionId);
        const other = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });
        const intruder = await connectSocket(url, tokens.signAccess(other));

        expect(await command(intruder, event, sessionId)).toEqual(refused('NOT_FOUND'));

        expect((await sessionOf(sessionId)).state).toBe('lobby');
        expect(await attemptsOf(sessionId)).toEqual([]);
      },
    );

    it('answers NOT_FOUND for a session that does not exist', async () => {
      const { owner } = await liveLobby();

      expect(await command(owner, 'session:end', '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5c')).toEqual(
        refused('NOT_FOUND'),
      );
    });

    it('refuses a student socket with FORBIDDEN', async () => {
      const { sessionId } = await liveLobby();
      const ana = await onlineStudent(sessionId);

      for (const event of [
        'session:start',
        'session:pause',
        'session:resume',
        'session:end',
      ] as const) {
        expect(await command(ana.socket, event, sessionId)).toEqual(refused('FORBIDDEN'));
      }
    });
  });

  describe('pause and resume', () => {
    it('shifts endsAt and every open deadline by the paused time, and adds it up', async () => {
      const { sessionId, owner, started, students } = await running(3);
      const [ana, ben, cleo] = students;
      if (!ana || !ben || !cleo) throw new Error('Three students');
      // Cleo is done before the pause: her deadline must not move.
      await t
        .http()
        .post('/api/student/attempt/submit')
        .set(auth(cleo.token))
        .send({ submitKey: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5d' })
        .expect(200);
      const paused = waitFor(ana.socket, 'session:paused');
      const resumed = waitFor(ana.socket, 'session:resumed');

      offsetMs = 5_000;
      const pauseAt = Date.now();
      expect(await command(owner, 'session:pause', sessionId)).toEqual({ ok: true, data: {} });
      const pausedEvent = await paused;
      expect(pausedEvent.sessionId).toBe(sessionId);
      expect(pausedEvent.pausedAt).toBeGreaterThanOrEqual(pauseAt);
      expect(pausedEvent.serverNow).toBe(pausedEvent.pausedAt);
      const whilePaused = await sessionOf(sessionId);
      expect(whilePaused).toMatchObject({ state: 'paused', pausedTotalSec: 0 });
      expect(whilePaused.pausedAt?.getTime()).toBe(pausedEvent.pausedAt);

      offsetMs = 25_000;
      const resumeAck = okData(await command(owner, 'session:resume', sessionId));
      const shift = resumeAck.serverNow - pausedEvent.pausedAt;
      expect(shift).toBeGreaterThanOrEqual(20_000);
      expect(resumeAck.endsAt).toBe(started.endsAt + shift);
      expect(await resumed).toEqual({ sessionId, ...resumeAck });

      const after = await sessionOf(sessionId);
      expect(after).toMatchObject({ state: 'running', pausedAt: null });
      expect(after.endsAt?.getTime()).toBe(started.endsAt + shift);
      expect(after.pausedTotalSec).toBe(Math.round(shift / 1_000));
      const deadlines = new Map(
        (await attemptsOf(sessionId)).map((a) => [a.participantId, a.deadlineAt?.getTime()]),
      );
      expect(deadlines.get(ana.participant.id)).toBe(started.endsAt + shift);
      expect(deadlines.get(ben.participant.id)).toBe(started.endsAt + shift);
      expect(deadlines.get(cleo.participant.id)).toBe(started.endsAt);

      // A second pause and resume add up.
      offsetMs = 30_000;
      okData(await command(owner, 'session:pause', sessionId));
      offsetMs = 32_400;
      const second = okData(await command(owner, 'session:resume', sessionId));
      const total = second.endsAt - started.endsAt;
      expect(total - shift).toBeGreaterThanOrEqual(2_400);
      const end = await sessionOf(sessionId);
      expect(end.pausedTotalSec).toBe(
        Math.round(shift / 1_000) + Math.round((total - shift) / 1_000),
      );
      const attempt = await db.prisma.attempt.findUniqueOrThrow({ where: { id: ana.attemptId } });
      expect(attempt.deadlineAt?.getTime()).toBe(second.endsAt);

      const actions = await db.prisma.auditLog.findMany({
        where: { targetId: sessionId, action: { in: ['session.paused', 'session.resumed'] } },
        orderBy: [{ at: 'asc' }, { id: 'asc' }],
        select: { action: true },
      });
      expect(actions.map(({ action }) => action)).toEqual([
        'session.paused',
        'session.resumed',
        'session.paused',
        'session.resumed',
      ]);
    });

    it('refuses a second pause and a resume while running', async () => {
      const { sessionId, owner } = await running(1);

      expect(await command(owner, 'session:resume', sessionId)).toEqual(
        refused('INVALID_TRANSITION'),
      );
      okData(await command(owner, 'session:pause', sessionId));
      expect(await command(owner, 'session:pause', sessionId)).toEqual(
        refused('INVALID_TRANSITION'),
      );
    });

    it('refuses saves while paused and takes them again after resume', async () => {
      const { sessionId, owner, students, snapshot } = await running(1);
      const [ana] = students;
      const [question] = snapshot.questions;
      if (!ana || !question) throw new Error('A student and a question');
      const save = (clientSeq: number) =>
        emitAck(ana.socket, 'answer:save', {
          attemptId: ana.attemptId,
          questionId: question.id,
          response: { optionId: 'o2' },
          clientSeq,
          timeSpentMs: 1_000,
        });
      okData(await command(owner, 'session:pause', sessionId));

      expect(await save(1)).toEqual(refused('SESSION_PAUSED'));
      // A reload or reconnect learns that the exam is paused.
      const read = await readAttempt(ana.token);
      const stored = await sessionOf(sessionId);
      expect(read.session).toEqual({ state: 'paused', pausedAt: stored.pausedAt?.getTime() });
      const watched = okData(
        await emitAck(ana.socket, 'attempt:watch', { attemptId: ana.attemptId }),
      );
      expect(watched).toMatchObject({
        status: 'in_progress',
        sessionState: 'paused',
        pausedAt: stored.pausedAt?.getTime(),
      });
      expect(await db.prisma.answer.count({ where: { attemptId: ana.attemptId } })).toBe(0);

      okData(await command(owner, 'session:resume', sessionId));
      const rosterAfterSave = waitFor(
        owner,
        'roster:update',
        ({ rows }) =>
          rows.some(
            ({ participantId, answered }) => participantId === ana.participant.id && answered === 1,
          ),
        ROSTER_BATCH_MS + MARGIN_MS * 2,
      );

      expect(okData(await save(2))).toMatchObject({ clientSeq: 2, stale: false });
      // The teacher's row shows the new answered count.
      await rosterAfterSave;
      const watchedAfter = okData(
        await emitAck(ana.socket, 'attempt:watch', { attemptId: ana.attemptId }),
      );
      expect(watchedAfter).toMatchObject({ sessionState: 'running', pausedAt: null });
    });

    it('refuses a submit while paused and takes it after resume', async () => {
      const { sessionId, owner, students } = await running(1);
      const [ana] = students;
      if (!ana) throw new Error('A student');
      const events = record(ana.socket, 'attempt:submitted');
      okData(await command(owner, 'session:pause', sessionId));

      const res = await submit(ana.token).expect(409);

      expect(res.body.error).toEqual({
        code: 'SESSION_PAUSED',
        message: ERROR_MESSAGES.SESSION_PAUSED,
      });
      const [open] = await attemptsOf(sessionId);
      expect(open).toMatchObject({ status: 'in_progress', submittedAt: null, submitKey: null });
      expect(events).toEqual([]);

      okData(await command(owner, 'session:resume', sessionId));
      expect((await submit(ana.token).expect(200)).body.reason).toBe('student');
    });

    it('returns the stored result while paused to a student who had submitted', async () => {
      const { sessionId, owner, students } = await running(1);
      const [ana] = students;
      if (!ana) throw new Error('A student');
      const first = await submit(ana.token).expect(200);
      okData(await command(owner, 'session:pause', sessionId));

      expect((await submit(ana.token).expect(200)).body).toEqual(first.body);
    });

    it('does not end a paused session when its time passes, and ends it after resume', async () => {
      const { sessionId, owner, students } = await running(1, { settings: NO_GRACE });
      await endIn(sessionId, 1_000);
      okData(await command(owner, 'session:pause', sessionId));

      await sleep(1_000 + MARGIN_MS);
      expect((await sessionOf(sessionId)).state).toBe('paused');
      const [ana] = students;
      if (!ana) throw new Error('A student');
      expect(
        (await db.prisma.attempt.findUniqueOrThrow({ where: { id: ana.attemptId } })).status,
      ).toBe('in_progress');

      const ended = waitFor(owner, 'session:ended', () => true, 5_000);
      okData(await command(owner, 'session:resume', sessionId));

      expect(await ended).toMatchObject({ sessionId, reason: 'time' });
      expect(await sessionOf(sessionId)).toMatchObject({ state: 'ended', endedReason: 'time' });
    });
  });

  describe('the time an attempt took', () => {
    const attemptOf = (participantId: string) =>
      db.prisma.attempt.findUniqueOrThrow({ where: { participantId } });
    /** `sec` plus the moment the test itself took. */
    const expectAbout = (actual: number | null, sec: number) => {
      expect(actual).toBeGreaterThanOrEqual(sec);
      expect(actual).toBeLessThanOrEqual(sec + 3);
    };
    const one = async (data: Partial<Prisma.ExamSessionUncheckedCreateInput> = {}) => {
      const session = await running(1, data);
      const [ana] = session.students;
      if (!ana) throw new Error('A student');
      return { ...session, ana };
    };

    it('is 15 minutes for a 15-minute exam paused for 10 and finished at time up', async () => {
      const { sessionId, owner, ana } = await one({ timeLimitSec: 900, settings: NO_GRACE });
      await pass(sessionId, 300);
      okData(await command(owner, 'session:pause', sessionId));
      await pass(sessionId, 600);
      okData(await command(owner, 'session:resume', sessionId));
      await pass(sessionId, 660);

      expect((await readAttempt(ana.token)).attempt.status).toBe('submitted');

      expect(await attemptOf(ana.participant.id)).toMatchObject({
        submitReason: 'time_up',
        durationSec: 900,
      });
    });

    it('is unchanged without a pause', async () => {
      const { sessionId, ana } = await one();
      await pass(sessionId, 45);
      await submit(ana.token).expect(200);

      const stored = await attemptOf(ana.participant.id);
      expect(stored.pausedMs).toBe(0);
      expectAbout(stored.durationSec, 45);
    });

    it('leaves out every pause', async () => {
      const { sessionId, owner, ana } = await one();
      for (const pausedSec of [100, 200]) {
        await pass(sessionId, 60);
        okData(await command(owner, 'session:pause', sessionId));
        await pass(sessionId, pausedSec);
        okData(await command(owner, 'session:resume', sessionId));
      }
      await pass(sessionId, 60);
      await submit(ana.token).expect(200);

      const stored = await attemptOf(ana.participant.id);
      expect(stored.pausedMs).toBeGreaterThanOrEqual(300_000);
      expect(stored.pausedMs).toBeLessThan(303_000);
      expectAbout(stored.durationSec, 180);
    });

    it('counts only from the start of a student who joined after a pause', async () => {
      const { sessionId, owner } = await one();
      okData(await command(owner, 'session:pause', sessionId));
      await pass(sessionId, 120);
      okData(await command(owner, 'session:resume', sessionId));
      const late = await student(sessionId);
      await readAttempt(late.token);
      await pass(sessionId, 30);
      await submit(late.token).expect(200);

      const stored = await attemptOf(late.participant.id);
      expect(stored.pausedMs).toBe(0);
      expectAbout(stored.durationSec, 30);
    });

    it('leaves out only the rest of the pause for a student who joined during it', async () => {
      const { sessionId, owner, ana } = await one();
      okData(await command(owner, 'session:pause', sessionId));
      await pass(sessionId, 60);
      const late = await student(sessionId);
      await readAttempt(late.token);
      await pass(sessionId, 40);
      okData(await command(owner, 'session:resume', sessionId));
      await pass(sessionId, 30);
      await submit(late.token).expect(200);

      const stored = await attemptOf(late.participant.id);
      expect(stored.pausedMs).toBeGreaterThanOrEqual(40_000);
      expect(stored.pausedMs).toBeLessThan(43_000);
      expectAbout(stored.durationSec, 30);
      expect((await attemptOf(ana.participant.id)).pausedMs).toBeGreaterThanOrEqual(100_000);
    });

    it('stops at the pause when the teacher ends a paused exam', async () => {
      const { sessionId, owner, ana } = await one();
      await pass(sessionId, 50);
      okData(await command(owner, 'session:pause', sessionId));
      await pass(sessionId, 100);
      const late = await student(sessionId); // Never saw the clock run.
      await readAttempt(late.token);
      okData(await command(owner, 'session:end', sessionId));

      expectAbout((await attemptOf(ana.participant.id)).durationSec, 50);
      expect((await attemptOf(late.participant.id)).durationSec).toBe(0);
    });
  });

  describe('session:end', () => {
    it('submits a full class of 150', async () => {
      const { sessionId, owner, session } = await running(1);
      const participants = await db.prisma.participant.createManyAndReturn({
        data: Array.from({ length: 149 }, (_, i) => ({
          sessionId,
          name: `Seeded ${i}`,
          nameKey: `seeded ${i}`,
          tokenHash: randomUUID(),
        })),
        select: { id: true },
      });
      await db.prisma.attempt.createMany({
        data: participants.map(({ id }) => ({
          participantId: id,
          sessionId,
          versionId: session.versionId,
          questionOrder: [],
          optionOrders: {},
          status: 'in_progress' as const,
          startedAt: new Date(),
          deadlineAt: new Date(Date.now() + 900_000),
          maxScore: 5,
        })),
      });

      // The web client waits this long for session:end too.
      const ack = await owner
        .timeout(SESSION_END_ACK_TIMEOUT_MS)
        .emitWithAck('session:end', { sessionId });

      expect(ack).toEqual({ ok: true, data: { submitted: 150 } });

      expect(
        await db.prisma.attempt.count({
          where: { sessionId, status: 'submitted', submitReason: 'teacher_ended' },
        }),
      ).toBe(150);
      expect((await sessionOf(sessionId)).state).toBe('ended');
    });

    it('submits everyone exactly once with teacher_ended and ends the session', async () => {
      const { sessionId, owner, students, session } = await running(3);
      const submittedEvents = students.map(({ socket }) => record(socket, 'attempt:submitted'));
      const endedForStudent = waitFor(students[0]?.socket as ClientSocket, 'session:ended');
      const endedForTeacher = waitFor(owner, 'session:ended');
      const before = Date.now();

      const ack = okData(await command(owner, 'session:end', sessionId));

      expect(ack).toEqual({ submitted: 3 });
      const studentEvent = await endedForStudent;
      expect(studentEvent).toMatchObject({ sessionId, reason: 'teacher' });
      expect(studentEvent.serverNow).toBeGreaterThanOrEqual(before);
      expect(await endedForTeacher).toEqual(studentEvent);
      await sleep(MARGIN_MS);
      for (const events of submittedEvents) {
        expect(events).toHaveLength(1);
        expect(events[0]?.reason).toBe('teacher_ended');
      }
      for (const attempt of await attemptsOf(sessionId)) {
        expect(attempt).toMatchObject({ status: 'submitted', submitReason: 'teacher_ended' });
      }
      const stored = await sessionOf(sessionId);
      expect(stored).toMatchObject({ state: 'ended', endedReason: 'teacher', pausedAt: null });
      expect(stored.endedAt).not.toBeNull();
      expect(
        await db.prisma.auditLog.count({ where: { targetId: sessionId, action: 'session.ended' } }),
      ).toBe(1);

      // A second end changes nothing.
      expect(await command(owner, 'session:end', sessionId)).toEqual(refused('INVALID_TRANSITION'));
      await sleep(MARGIN_MS);
      for (const events of submittedEvents) expect(events).toHaveLength(1);

      // The join code is released: another session may take it.
      const reuse = await createExamSession(db.prisma, {
        mode: 'live',
        state: 'lobby',
        opensAt: null,
        closesAt: null,
        joinCode: session.joinCode,
      });
      expect(reuse.session.joinCode).toBe(session.joinCode);
    });

    it('leaves one submit when a student submits at the same moment', async () => {
      const { sessionId, owner, students } = await running(1);
      const [ana] = students;
      if (!ana) throw new Error('A student');
      const events = record(ana.socket, 'attempt:submitted');

      const [ack, res] = await Promise.all([
        command(owner, 'session:end', sessionId),
        t
          .http()
          .post('/api/student/attempt/submit')
          .set(auth(ana.token))
          .send({ submitKey: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5e' }),
      ]);
      await sleep(MARGIN_MS);

      expect(res.status).toBe(200);
      const { submitted } = okData(ack);
      const attempt = await db.prisma.attempt.findUniqueOrThrow({ where: { id: ana.attemptId } });
      expect(attempt.status).toBe('submitted');
      // The end counts the attempt only if it was the one that submitted it.
      expect(submitted).toBe(attempt.submitReason === 'teacher_ended' ? 1 : 0);
      expect(events).toHaveLength(1);
      expect(
        await db.prisma.auditLog.count({
          where: { targetId: ana.attemptId, action: 'attempt.submitted' },
        }),
      ).toBe(1);
    });

    it('ends a paused session and clears the pause', async () => {
      const { sessionId, owner } = await running(2);
      okData(await command(owner, 'session:pause', sessionId));

      expect(okData(await command(owner, 'session:end', sessionId))).toEqual({ submitted: 2 });

      expect(await sessionOf(sessionId)).toMatchObject({ state: 'ended', pausedAt: null });
    });

    it('ends a lobby with nobody to submit', async () => {
      const { sessionId, owner } = await liveLobby();

      expect(okData(await command(owner, 'session:end', sessionId))).toEqual({ submitted: 0 });
      expect(await sessionOf(sessionId)).toMatchObject({ state: 'ended', endedReason: 'teacher' });
    });

    it('ends a scheduled session too, submitting the attempts in progress', async () => {
      const exam = await createExamSession(db.prisma);
      const owner = await connectSocket(url, tokens.signAccess(exam.teacher));
      const ana = await student(exam.session.id);
      await t.http().post('/api/student/attempt/start').set(auth(ana.token)).expect(201);

      expect(okData(await command(owner, 'session:end', exam.session.id))).toEqual({
        submitted: 1,
      });
      expect(await sessionOf(exam.session.id)).toMatchObject({
        state: 'ended',
        endedReason: 'teacher',
      });
    });
  });

  describe('ending a scheduled exam early', () => {
    it('submits everyone, tells both rooms, and the window close then changes nothing', async () => {
      const closesAt = new Date(Date.now() + 3_000);
      const exam = await createExamSession(db.prisma, { closesAt });
      const { id: sessionId } = exam.session;
      t.app.get(DeadlineScheduler).armWindowClose(sessionId, closesAt.getTime());
      const owner = await connectSocket(url, tokens.signAccess(exam.teacher));
      okData(await emitAck(owner, 'live:watch', { sessionId }));
      const ana = await onlineStudent(sessionId);
      await t.http().post('/api/student/attempt/start').set(auth(ana.token)).expect(201);
      const ended = [record(owner, 'session:ended'), record(ana.socket, 'session:ended')];
      const submitted = waitFor(ana.socket, 'attempt:submitted');

      expect(okData(await command(owner, 'session:end', sessionId))).toEqual({ submitted: 1 });
      expect(await submitted).toMatchObject({ reason: 'teacher_ended' });
      const early = await sessionOf(sessionId);
      expect(early).toMatchObject({ state: 'ended', endedReason: 'teacher' });
      expect(early.endedAt?.getTime()).toBeLessThan(closesAt.getTime());

      await sleep(closesAt.getTime() - Date.now() + MARGIN_MS);

      expect(await sessionOf(sessionId)).toEqual(early);
      for (const events of ended) {
        expect(events).toEqual([expect.objectContaining({ sessionId, reason: 'teacher' })]);
      }
    });
  });

  describe('the endsAt timer', () => {
    it('is armed by start at endsAt plus the grace, and moved by resume', async () => {
      const arm = jest.spyOn(t.app.get(DeadlineScheduler), 'armSessionEnd');
      const { sessionId, owner, started } = await running(1);
      const graceMs = DEFAULT_SESSION_SETTINGS.graceSec * 1_000;

      expect(arm).toHaveBeenLastCalledWith(sessionId, started.endsAt + graceMs);
      okData(await command(owner, 'session:pause', sessionId));
      offsetMs = 5_000;
      const resumed = okData(await command(owner, 'session:resume', sessionId));

      expect(arm).toHaveBeenLastCalledWith(sessionId, resumed.endsAt + graceMs);
    });

    it('ends the session with reason time and submits whoever is left', async () => {
      const { sessionId, owner, students } = await running(2, { settings: NO_GRACE });
      await endIn(sessionId, 1_000);
      const ended = waitFor(students[0]?.socket as ClientSocket, 'session:ended');
      const teacherEnded = waitFor(owner, 'session:ended');

      expect(await ended).toMatchObject({ sessionId, reason: 'time' });
      expect(await teacherEnded).toMatchObject({ sessionId, reason: 'time' });

      expect(await sessionOf(sessionId)).toMatchObject({ state: 'ended', endedReason: 'time' });
      for (const attempt of await attemptsOf(sessionId)) {
        expect(attempt).toMatchObject({ status: 'submitted', submitReason: 'time_up' });
      }
      expect(
        await db.prisma.auditLog.findMany({
          where: { targetId: sessionId, action: 'session.ended' },
          select: { actorType: true, metadata: true },
        }),
      ).toEqual([{ actorType: 'system', metadata: expect.objectContaining({ reason: 'time' }) }]);
    });

    it('is recovered at boot for a running session whose time ran out while the API was down', async () => {
      const exam = await createExamSession(db.prisma, {
        mode: 'live',
        state: 'running',
        opensAt: null,
        closesAt: null,
        startedAt: new Date(Date.now() - 120_000),
        endsAt: new Date(Date.now() - 60_000),
        settings: NO_GRACE,
      });
      const scheduler = t.app.get(DeadlineScheduler);

      scheduler.onApplicationBootstrap();
      await scheduler.whenRecovered();

      expect(await sessionOf(exam.session.id)).toMatchObject({
        state: 'ended',
        endedReason: 'time',
      });
    });
  });

  describe('late join', () => {
    const join = async (code: string, name: string): Promise<JoinResponse> => {
      const res = await t.http().post('/api/student/join').send({ code, name }).expect(201);
      return joinResponseSchema.parse(res.body) as JoinResponse;
    };

    it('gives a student who joins a running exam an attempt with deadlineAt = endsAt', async () => {
      const { session, sessionId, started, owner } = await running(1);
      const roster = waitFor(
        owner,
        'roster:update',
        ({ rows }) =>
          rows.some(({ name, status }) => name === 'Late Comer' && status !== 'waiting'),
        ROSTER_BATCH_MS + MARGIN_MS * 2,
      );

      const joined = await join(session.joinCode, 'Late Comer');

      const attempt = await db.prisma.attempt.findUniqueOrThrow({
        where: { participantId: joined.participant.id },
      });
      expect(attempt.status).toBe('in_progress');
      expect(attempt.deadlineAt?.getTime()).toBe(started.endsAt);
      const body = await readAttempt(joined.accessToken);
      expect(body.attempt.deadlineAt).toBe(started.endsAt);
      const update = await roster;
      expect(update.rows.find(({ name }) => name === 'Late Comer')).toMatchObject({
        participantId: joined.participant.id,
        answered: 0,
        submittedAt: null,
      });
      expect(await attemptsOf(sessionId)).toHaveLength(2);
    });

    it('gives a lobby student who was away at Start an attempt when they come back', async () => {
      const { sessionId, owner } = await liveLobby();
      await onlineStudent(sessionId);
      const away = await student(sessionId);
      const started = okData(await command(owner, 'session:start', sessionId));

      const body = await readAttempt(away.token);

      expect(body.attempt).toMatchObject({ status: 'in_progress', deadlineAt: started.endsAt });
      expect(await attemptsOf(sessionId)).toHaveLength(2);
    });

    it('moves a late joiner of a paused exam on resume like everyone else', async () => {
      const { sessionId, owner, started } = await running(1);
      okData(await command(owner, 'session:pause', sessionId));
      const late = await student(sessionId);

      expect((await readAttempt(late.token)).attempt.deadlineAt).toBe(started.endsAt);
      offsetMs = 20_000;
      const resumed = okData(await command(owner, 'session:resume', sessionId));

      expect((await readAttempt(late.token)).attempt.deadlineAt).toBe(resumed.endsAt);
    });

    it('gives nothing once the exam has ended', async () => {
      const { sessionId, owner } = await running(1);
      okData(await command(owner, 'session:end', sessionId));
      const late = await student(sessionId);

      const res = await t.http().get('/api/student/attempt').set(auth(late.token));

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('EXAM_CLOSED');
      expect(await attemptsOf(sessionId)).toHaveLength(1);
    });
  });

  describe('participant:allow-rejoin (other-device resume)', () => {
    const NAME = 'Aminata Diallo';
    const WINDOW_MS = REJOIN_WINDOW_MIN * 60_000;

    /** A join from a browser without cookies: a new device each time. */
    const join = (code: string, name: string) =>
      t.http().post('/api/student/join').send({ code, name });
    const joinOk = async (code: string, name: string): Promise<JoinResponse> =>
      joinResponseSchema.parse((await join(code, name).expect(201)).body) as JoinResponse;

    const allow = (socket: ClientSocket, sessionId: string, participantId: string) =>
      emitAck(socket, 'participant:allow-rejoin', { sessionId, participantId });
    const participantOf = (id: string) =>
      db.prisma.participant.findUniqueOrThrow({ where: { id } });

    /** A live lobby with one student who joined over REST and is online on that device. */
    const withStudent = async () => {
      const lobby = await liveLobby();
      const first = await joinOk(lobby.session.joinCode, NAME);
      const oldSocket = await connectSocket(url, first.accessToken);
      return { ...lobby, first, participantId: first.participant.id, oldSocket };
    };

    it('lets the owner open a 10-minute window, stored and audited without names', async () => {
      const { owner, sessionId, participantId } = await withStudent();
      const before = Date.now();

      const { until } = okData(await allow(owner, sessionId, participantId));

      expect(until).toBeGreaterThanOrEqual(before + WINDOW_MS);
      expect(until).toBeLessThanOrEqual(Date.now() + WINDOW_MS);
      expect((await participantOf(participantId)).rejoinAllowedUntil?.getTime()).toBe(until);
      const logs = await db.prisma.auditLog.findMany({
        where: { action: 'participant.rejoin_allowed', targetId: participantId },
      });
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({
        actorType: 'teacher',
        targetType: 'participant',
        metadata: { sessionId, participantId },
      });
      expect(JSON.stringify(logs[0])).not.toContain(NAME);
    });

    it('answers NOT_FOUND to another teacher and changes nothing', async () => {
      const { sessionId, participantId } = await withStudent();
      const other = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });
      const intruder = await connectSocket(url, tokens.signAccess(other));

      expect(await allow(intruder, sessionId, participantId)).toEqual(refused('NOT_FOUND'));

      expect((await participantOf(participantId)).rejoinAllowedUntil).toBeNull();
    });

    it('refuses a student socket with FORBIDDEN', async () => {
      const { sessionId, participantId, oldSocket } = await withStudent();

      expect(await allow(oldSocket, sessionId, participantId)).toEqual(refused('FORBIDDEN'));
    });

    it('answers NOT_FOUND for a participant of another session', async () => {
      const { owner, sessionId } = await withStudent();
      const elsewhere = await liveLobby();
      const stranger = await student(elsewhere.sessionId);

      expect(await allow(owner, sessionId, stranger.participant.id)).toEqual(refused('NOT_FOUND'));
      expect((await participantOf(stranger.participant.id)).rejoinAllowedUntil).toBeNull();
    });

    it('refuses an ended session with INVALID_TRANSITION', async () => {
      const { owner, sessionId, participantId } = await withStudent();
      okData(await command(owner, 'session:end', sessionId));

      expect(await allow(owner, sessionId, participantId)).toEqual(refused('INVALID_TRANSITION'));
      expect((await participantOf(participantId)).rejoinAllowedUntil).toBeNull();
    });

    it('refuses an invalid payload, naming the problem', async () => {
      const { owner, sessionId } = await withStudent();

      const ack = await emitAck(owner, 'participant:allow-rejoin', {
        sessionId,
        participantId: 'p1',
      });

      expect(ack).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_ERROR', message: expect.stringContaining('participantId') },
      });
    });

    it(`is rate limited to ${REJOIN_RATE_LIMIT.max} a minute per teacher`, async () => {
      const { owner, sessionId, participantId } = await withStudent();

      const acks = [];
      for (let i = 0; i < REJOIN_RATE_LIMIT.max; i++) {
        acks.push(await allow(owner, sessionId, participantId));
      }
      const over = await allow(owner, sessionId, participantId);

      expect(acks.every(({ ok }) => ok)).toBe(true);
      expect(over).toEqual(refused('RATE_LIMITED'));
    });

    it('lets the student move to a new device once inside the window', async () => {
      const { owner, session, sessionId, participantId, first } = await withStudent();
      okData(await allow(owner, sessionId, participantId));

      const moved = await joinOk(session.joinCode, NAME);

      expect(moved.participant.id).toBe(participantId);
      expect(moved.accessToken).not.toBe(first.accessToken);
      expect((await participantOf(participantId)).rejoinAllowedUntil).toBeNull();
      // The window is single-use.
      const again = await join(session.joinCode, NAME).expect(409);
      expect((again.body as { error: { code: string } }).error.code).toBe('NAME_TAKEN');
    });

    it('refuses the same name once the window has passed', async () => {
      const { owner, session, sessionId, participantId } = await withStudent();
      okData(await allow(owner, sessionId, participantId));
      await db.prisma.participant.update({
        where: { id: participantId },
        data: { rejoinAllowedUntil: new Date(Date.now() - 1_000) },
      });

      const late = await join(session.joinCode, NAME).expect(409);

      expect((late.body as { error: { code: string } }).error.code).toBe('NAME_TAKEN');
    });

    it('closes the old device: participant:replaced, a server disconnect, no way back', async () => {
      const { owner, session, sessionId, participantId, oldSocket, first } = await withStudent();
      const replaced = record(oldSocket, 'participant:replaced');
      const disconnected = new Promise<string>((resolve) =>
        oldSocket.once('disconnect', (reason) => resolve(reason)),
      );
      okData(await allow(owner, sessionId, participantId));

      const moved = await joinOk(session.joinCode, NAME);

      expect(await disconnected).toBe('io server disconnect');
      expect(replaced).toEqual([{}]);
      expect(await handshakeError(url, first.accessToken)).toEqual({
        code: 'PARTICIPANT_REPLACED',
        message: ERROR_MESSAGES.PARTICIPANT_REPLACED,
      });
      const newSocket = await connectSocket(url, moved.accessToken);
      expect(newSocket.connected).toBe(true);
      // The new device's socket is not closed by the move.
      await sleep(MARGIN_MS);
      expect(newSocket.connected).toBe(true);
    });
  });
});
