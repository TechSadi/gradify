import { setTimeout as sleep } from 'node:timers/promises';
import {
  type AnswerResponse,
  type AttemptResult,
  attemptResultSchema,
  type StudentAttempt,
  studentAttemptSchema,
} from '@gradify/shared';
import { io } from 'socket.io-client';
import type { Prisma } from '../../src/generated/prisma/client';
import { AttemptsService } from '../../src/modules/attempts/attempts.service';
import { TokensService } from '../../src/modules/auth/tokens';
import { SessionCommandsService } from '../../src/modules/live/sessionCommands.service';
import { DeadlineScheduler } from '../../src/realtime/deadlineScheduler';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import {
  createExamSession,
  createParticipant,
  DEFAULT_SESSION_SETTINGS,
} from '../support/factories';
import {
  type ClientSocket,
  closeSockets,
  connectSocket,
  emitAck,
  listenTestApp,
  waitFor,
} from '../support/socket';

const NO_GRACE = { ...DEFAULT_SESSION_SETTINGS, graceSec: 0 };

/** The host stops the API with SIGTERM and starts a new one: app.close() runs the same hooks. */
describe('restarting the API', () => {
  let db: TestDatabase;
  let apps: TestApp[] = [];

  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterEach(async () => {
    closeSockets();
    for (const app of apps) await app.close();
    apps = [];
  });
  afterAll(() => db.close());

  const boot = async () => {
    const t = await createTestApp(db);
    apps.push(t);
    const url = await listenTestApp(t);
    await t.app.get(DeadlineScheduler).whenRecovered();
    return { t, url };
  };
  const shutDown = async (t: TestApp) => {
    apps = apps.filter((app) => app !== t);
    await t.close();
  };

  /** A student in a scheduled exam, with a token that works on every instance. */
  const enrol = async (t: TestApp, data: Partial<Prisma.ExamSessionUncheckedCreateInput> = {}) => {
    const exam = await createExamSession(db.prisma, data);
    const participant = await createParticipant(db.prisma, exam.session.id);
    const token = t.app.get(TokensService).signStudent({
      participantId: participant.id,
      sessionId: exam.session.id,
      tokenHash: participant.tokenHash,
    });
    return { ...exam, token, headers: { Authorization: `Bearer ${token}` } };
  };
  const start = async (t: TestApp, headers: { Authorization: string }): Promise<StudentAttempt> => {
    const res = await t.http().post('/api/student/attempt/start').set(headers).expect(201);
    return studentAttemptSchema.parse(res.body);
  };
  const save = (
    socket: ClientSocket,
    attemptId: string,
    questionId: string | undefined,
    response: AnswerResponse,
    clientSeq: number,
  ) =>
    emitAck(socket, 'answer:save', { attemptId, questionId, response, clientSeq, timeSpentMs: 0 });
  const sessionOf = (id: string) => db.prisma.examSession.findUniqueOrThrow({ where: { id } });

  /** Delays the next call of `method` and says when it began, so a shutdown can overlap it. */
  const slowDown = <T extends object, K extends keyof T & string>(service: T, method: K) => {
    const original = (service[method] as (...args: unknown[]) => Promise<unknown>).bind(service);
    return new Promise<void>((begun) => {
      (jest.spyOn(service, method as never) as unknown as jest.SpyInstance).mockImplementationOnce(
        async (...args: unknown[]) => {
          begun();
          await sleep(300);
          return original(...args);
        },
      );
    });
  };

  describe('mid-exam', () => {
    it('loses nothing: same deadline, order and answers, then submits at closing', async () => {
      const first = await boot();
      const closesAt = new Date(Date.now() + 10_000);
      const s = await enrol(first.t, { closesAt, settings: NO_GRACE });
      const [mcq, trueFalse, blank] = s.snapshot.questions;
      const before = await start(first.t, s.headers);
      const attemptId = before.attempt.id;
      const socket = await connectSocket(first.url, s.token);
      expect((await save(socket, attemptId, mcq?.id, { optionId: 'o2' }, 1)).ok).toBe(true);
      expect((await save(socket, attemptId, trueFalse?.id, { value: true }, 2)).ok).toBe(true);

      await shutDown(first.t);
      const second = await boot();

      const res = await second.t.http().get('/api/student/attempt').set(s.headers).expect(200);
      const after = studentAttemptSchema.parse(res.body);
      expect(after.attempt).toEqual(before.attempt);
      expect(after.attempt.deadlineAt).toBe(closesAt.getTime());
      expect(after.questions).toEqual(before.questions);
      expect(after.answers).toEqual({
        [mcq?.id ?? '']: { response: { optionId: 'o2' }, clientSeq: 1 },
        [trueFalse?.id ?? '']: { response: { value: true }, clientSeq: 2 },
      });

      const again = await connectSocket(second.url, s.token);
      expect(await emitAck(again, 'attempt:watch', { attemptId })).toMatchObject({
        ok: true,
        data: { status: 'in_progress', deadlineAt: closesAt.getTime(), sessionState: 'open' },
      });
      expect((await save(again, attemptId, blank?.id, { text: 'queue' }, 3)).ok).toBe(true);

      // Nothing else is sent: the new process closes the window and submits on its own.
      const [submitted, ended] = await Promise.all([
        waitFor(again, 'attempt:submitted', undefined, 15_000),
        waitFor(again, 'session:ended', undefined, 15_000),
      ]);
      expect(submitted).toEqual({
        attemptId,
        reason: 'time_up',
        score: 5,
        maxScore: 5,
        percent: 100,
      } satisfies AttemptResult);
      expect(ended).toMatchObject({ sessionId: s.session.id, reason: 'window_closed' });
    });

    it('catches up on a window that closed while the API was down', async () => {
      const first = await boot();
      const closesAt = new Date(Date.now() + 2_000);
      const s = await enrol(first.t, { closesAt, settings: NO_GRACE });
      const { attempt } = await start(first.t, s.headers);
      const socket = await connectSocket(first.url, s.token);
      const [mcq] = s.snapshot.questions;
      expect((await save(socket, attempt.id, mcq?.id, { optionId: 'o2' }, 1)).ok).toBe(true);

      await shutDown(first.t);
      await sleep(Math.max(0, closesAt.getTime() - Date.now()) + 200);
      expect(await sessionOf(s.session.id)).toMatchObject({ endedAt: null });
      const { t } = await boot();

      expect(await sessionOf(s.session.id)).toMatchObject({
        state: 'ended',
        endedReason: 'window_closed',
        endedAt: closesAt,
      });
      const res = await t.http().get('/api/student/attempt/result').set(s.headers).expect(200);
      expect(attemptResultSchema.parse(res.body)).toMatchObject({ reason: 'time_up', score: 2 });
    });
  });

  describe('graceful shutdown', () => {
    it.each(['websocket', 'polling'] as const)(
      'says server:restarting over %s, then drops the connection so the client reconnects',
      async (transport) => {
        const { t, url } = await boot();
        const s = await enrol(t);
        const socket: ClientSocket = io(url, {
          auth: { token: s.token },
          transports: [transport],
          reconnection: false,
          forceNew: true,
        });
        try {
          await new Promise<void>((resolve, reject) => {
            socket.once('connect', resolve);
            socket.once('connect_error', reject);
          });
          const restarting = waitFor(socket, 'server:restarting');
          const dropped = new Promise<string>((resolve) => {
            socket.once('disconnect', (reason) => resolve(reason));
          });

          await shutDown(t);

          expect(await restarting).toEqual({});
          // After "io server disconnect" socket.io-client would stay offline.
          expect(['transport close', 'transport error']).toContain(await dropped);
        } finally {
          socket.close();
        }
      },
    );

    it('finishes and acks a save that is already running', async () => {
      const { t, url } = await boot();
      const s = await enrol(t);
      const { attempt } = await start(t, s.headers);
      const socket = await connectSocket(url, s.token);
      const running = slowDown(t.app.get(AttemptsService), 'saveAnswer');

      const ack = save(socket, attempt.id, s.snapshot.questions[0]?.id, { optionId: 'o2' }, 1);
      await running;
      await shutDown(t);

      expect(await ack).toMatchObject({ ok: true });
      expect(await db.prisma.answer.count({ where: { attemptId: attempt.id } })).toBe(1);
    });

    it('still tells the students when an End is running', async () => {
      const { t, url } = await boot();
      const s = await enrol(t);
      const student = await connectSocket(url, s.token);
      const owner = await connectSocket(url, t.app.get(TokensService).signAccess(s.teacher));
      const running = slowDown(t.app.get(SessionCommandsService), 'end');
      const ended = waitFor(student, 'session:ended');

      const ack = emitAck(owner, 'session:end', { sessionId: s.session.id });
      await running;
      await shutDown(t);

      expect(await ack).toMatchObject({ ok: true });
      expect(await ended).toMatchObject({ sessionId: s.session.id, reason: 'teacher' });
    });
  });
});
