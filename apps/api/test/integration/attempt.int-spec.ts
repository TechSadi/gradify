import { type StudentAttempt, studentAttemptSchema } from '@gradify/shared';
import type { Prisma } from '../../src/generated/prisma/client';
import { TokensService } from '../../src/modules/auth/tokens';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import {
  createExamSession,
  createParticipant,
  DEFAULT_SESSION_SETTINGS,
} from '../support/factories';

const MINUTE_MS = 60_000;
const ANSWER_KEY_FIELDS = ['correct', 'accepted', 'matchRules', 'explanation', 'source'];

/** Every key in a JSON value, at any depth. */
function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf);
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]);
}

describe('student attempt (REST)', () => {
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

  /** A student who joined a session (scheduled and open by default), with their token. */
  const setup = async (data: Partial<Prisma.ExamSessionUncheckedCreateInput> = {}) => {
    const exam = await createExamSession(db.prisma, data);
    const participant = await createParticipant(db.prisma, exam.session.id);
    const token = tokens.signStudent({
      participantId: participant.id,
      sessionId: exam.session.id,
      tokenHash: participant.tokenHash,
    });
    return { ...exam, participant, token };
  };

  const start = (token: string) =>
    t.http().post('/api/student/attempt/start').set('Authorization', `Bearer ${token}`);
  const read = (token: string) =>
    t.http().get('/api/student/attempt').set('Authorization', `Bearer ${token}`);
  const usageOf = (userId: string) =>
    db.prisma.usageCounter.findMany({ where: { userId }, select: { attempts: true } });

  describe('POST /api/student/attempt/start', () => {
    it('starts inside the window with the full time limit', async () => {
      const { token, participant, session, version, teacher, snapshot } = await setup();
      const before = Date.now();

      const res = await start(token).expect(201);
      const after = Date.now();

      expect(res.headers['cache-control']).toBe('no-store');
      const body: StudentAttempt = studentAttemptSchema.parse(res.body);
      const stored = await db.prisma.attempt.findUniqueOrThrow({
        where: { participantId: participant.id },
      });
      expect(body.attempt.id).toBe(stored.id);
      expect(stored).toMatchObject({
        sessionId: session.id,
        versionId: version.id,
        status: 'in_progress',
      });
      expect(Number(stored.maxScore)).toBe(5);
      const startedAt = stored.startedAt?.getTime() ?? 0;
      expect(startedAt).toBeGreaterThanOrEqual(before);
      expect(startedAt).toBeLessThanOrEqual(after);
      expect(stored.deadlineAt?.getTime()).toBe(startedAt + 1800 * 1000);
      expect(body.attempt).toEqual({
        id: stored.id,
        status: 'in_progress',
        startedAt,
        deadlineAt: startedAt + 1800 * 1000,
        questionCount: 3,
      });
      expect(body.questions.map(({ id }) => id).sort()).toEqual(
        snapshot.questions.map(({ id }) => id).sort(),
      );
      expect(body.answers).toEqual({});
      expect(body.flags).toEqual([]);
      expect(body.monitoring).toBe('standard');
      expect(body.instructions).toBe('Answer every question. No notes.');
      expect(body.serverNow).toBeGreaterThanOrEqual(before);
      expect(await usageOf(teacher.id)).toEqual([{ attempts: 1 }]);
    });

    it('never gives a deadline after the window closes', async () => {
      const closesAt = new Date(Date.now() + 10 * MINUTE_MS);
      const { token, participant } = await setup({ closesAt });

      const res = await start(token).expect(201);

      const stored = await db.prisma.attempt.findUniqueOrThrow({
        where: { participantId: participant.id },
      });
      expect(stored.deadlineAt?.getTime()).toBe(closesAt.getTime());
      expect(studentAttemptSchema.parse(res.body).attempt.deadlineAt).toBe(closesAt.getTime());
    });

    it('gives 5 minutes to a student who starts 5 minutes before the window closes', async () => {
      const { token } = await setup({
        timeLimitSec: 15 * 60,
        closesAt: new Date(Date.now() + 5 * MINUTE_MS),
      });

      const { attempt, serverNow } = studentAttemptSchema.parse(
        (await start(token).expect(201)).body,
      );

      const left = (attempt.deadlineAt ?? 0) - serverNow;
      expect(left).toBeLessThanOrEqual(5 * MINUTE_MS);
      expect(left).toBeGreaterThan(5 * MINUTE_MS - 10_000);
    });

    it('stores the order it shows, from a shuffle seeded by the attempt id', async () => {
      const { token, participant } = await setup();

      const body = studentAttemptSchema.parse((await start(token).expect(201)).body);

      const stored = await db.prisma.attempt.findUniqueOrThrow({
        where: { participantId: participant.id },
      });
      expect(body.questions.map(({ id }) => id)).toEqual(stored.questionOrder);
      const mcq = body.questions.find(({ type }) => type === 'mcq');
      const optionOrders = stored.optionOrders as Record<string, string[]>;
      expect(mcq?.options?.map(({ id }) => id)).toEqual(optionOrders[mcq?.id ?? '']);
      expect(body.questions.map(({ number }) => number)).toEqual([1, 2, 3]);
    });

    it('keeps the version’s order when shuffling is off', async () => {
      const settings = {
        ...DEFAULT_SESSION_SETTINGS,
        shuffleQuestions: false,
        shuffleOptions: false,
      };
      const { token, snapshot } = await setup({ settings });

      const body = studentAttemptSchema.parse((await start(token).expect(201)).body);

      expect(body.questions.map(({ id }) => id)).toEqual(snapshot.questions.map(({ id }) => id));
      expect(body.questions[0]?.options?.map(({ id }) => id)).toEqual(['o1', 'o2', 'o3']);
    });

    it('returns the same attempt with the same deadline when started again', async () => {
      const { token, participant, teacher } = await setup();
      const first = studentAttemptSchema.parse((await start(token).expect(201)).body);

      const again = await start(token).expect(200);

      const second = studentAttemptSchema.parse(again.body);
      expect(second.attempt).toEqual(first.attempt);
      expect(second.questions).toEqual(first.questions);
      expect(await db.prisma.attempt.count({ where: { participantId: participant.id } })).toBe(1);
      expect(await usageOf(teacher.id)).toEqual([{ attempts: 1 }]);
    });

    it('creates one attempt when two starts arrive at once', async () => {
      const { token, participant, teacher } = await setup();

      const results = await Promise.all([start(token), start(token), start(token)]);

      expect(results.map(({ status }) => status).sort()).toEqual([200, 200, 201]);
      const ids = new Set(results.map(({ body }) => (body as StudentAttempt).attempt.id));
      expect(ids.size).toBe(1);
      expect(await db.prisma.attempt.count({ where: { participantId: participant.id } })).toBe(1);
      expect(await usageOf(teacher.id)).toEqual([{ attempts: 1 }]);
    });

    it('refuses before the window opens, saying when it opens', async () => {
      const opensAt = new Date(Date.now() + 30 * MINUTE_MS);
      const { token, participant } = await setup({
        opensAt,
        closesAt: new Date(Date.now() + 90 * MINUTE_MS),
      });

      const res = await start(token).expect(409);

      expect(res.body.error).toEqual({
        code: 'EXAM_NOT_OPEN',
        message: 'This exam hasn’t opened yet.',
        details: { opensAt: opensAt.toISOString() },
      });
      expect(await db.prisma.attempt.count({ where: { participantId: participant.id } })).toBe(0);
    });

    it('refuses after the window closed', async () => {
      const { token, participant } = await setup({
        opensAt: new Date(Date.now() - 90 * MINUTE_MS),
        closesAt: new Date(Date.now() - MINUTE_MS),
      });

      const res = await start(token).expect(409);

      expect(res.body.error.code).toBe('EXAM_CLOSED');
      expect(await db.prisma.attempt.count({ where: { participantId: participant.id } })).toBe(0);
    });

    it('refuses once the teacher ended the exam early', async () => {
      const { token, participant } = await setup({ state: 'ended', endedAt: new Date() });

      const res = await start(token).expect(409);

      expect(res.body.error.code).toBe('EXAM_CLOSED');
      expect(await db.prisma.attempt.count({ where: { participantId: participant.id } })).toBe(0);
    });

    it('creates nothing when the exam ends while Start is running', async () => {
      const { token, participant, session, teacher } = await setup();
      const prisma = t.app.get(PrismaService);
      const transaction = prisma.transaction.bind(prisma);
      // The end commits after Start read the open session and before its transaction.
      const spy = jest.spyOn(prisma, 'transaction').mockImplementationOnce(async (run) => {
        await db.prisma.examSession.update({
          where: { id: session.id },
          data: { state: 'ended', endedAt: new Date(), endedReason: 'teacher' },
        });
        return transaction(run);
      });

      const res = await start(token);
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('EXAM_CLOSED');
      expect(await db.prisma.attempt.count({ where: { participantId: participant.id } })).toBe(0);
      expect(await usageOf(teacher.id)).toEqual([]);
    });

    it('refuses a live session: its attempts start with the teacher', async () => {
      const { token, participant } = await setup({
        mode: 'live',
        state: 'lobby',
        opensAt: null,
        closesAt: null,
      });

      const res = await start(token).expect(409);

      expect(res.body.error.code).toBe('INVALID_TRANSITION');
      expect(await db.prisma.attempt.count({ where: { participantId: participant.id } })).toBe(0);
    });

    it('needs a student token', async () => {
      const { teacher } = await setup();

      await t.http().post('/api/student/attempt/start').expect(401);
      const teacherToken = tokens.signAccess(teacher);
      const res = await start(teacherToken).expect(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('refuses a participant who continued on another device', async () => {
      const { token, participant } = await setup();
      await db.prisma.participant.update({
        where: { id: participant.id },
        data: { tokenHash: 'f'.repeat(64) },
      });

      const res = await start(token).expect(403);

      expect(res.body.error.code).toBe('PARTICIPANT_REPLACED');
    });
  });

  describe('GET /api/student/attempt', () => {
    it('returns the attempt without any answer key, and not for caching', async () => {
      const { token } = await setup();
      const started = studentAttemptSchema.parse((await start(token).expect(201)).body);

      const res = await read(token).expect(200);

      expect(res.headers['cache-control']).toBe('no-store');
      const body = studentAttemptSchema.parse(res.body);
      expect(body.attempt).toEqual(started.attempt);
      expect(body.questions).toEqual(started.questions);
      expect(keysOf(res.body).filter((key) => ANSWER_KEY_FIELDS.includes(key))).toEqual([]);
      for (const secret of ['a queue', 'ignoreAccents', 'graceSec']) {
        expect(JSON.stringify(res.body)).not.toContain(secret);
      }
    });

    it('returns the saved answers with their clientSeq', async () => {
      const { token, snapshot } = await setup();
      const { attempt } = studentAttemptSchema.parse((await start(token).expect(201)).body);
      const [mcq] = snapshot.questions;
      await db.prisma.answer.create({
        data: {
          attemptId: attempt.id,
          questionId: mcq?.id ?? '',
          response: { optionId: 'o3' },
          clientSeq: 7,
        },
      });

      const body = studentAttemptSchema.parse((await read(token).expect(200)).body);

      expect(body.answers).toEqual({
        [mcq?.id ?? '']: { response: { optionId: 'o3' }, clientSeq: 7 },
      });
    });

    it('is 404 before the student started', async () => {
      const { token } = await setup();

      const res = await read(token).expect(404);

      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it.each([
      ['a scheduled exam whose window closed', { closesAt: new Date(Date.now() - MINUTE_MS) }],
      ['a scheduled exam the teacher ended', { state: 'ended', endedAt: new Date() }],
      [
        'a live exam that ended',
        { mode: 'live', state: 'ended', opensAt: null, closesAt: null, endedAt: new Date() },
      ],
      [
        'a live exam whose time is up',
        {
          mode: 'live',
          state: 'running',
          opensAt: null,
          closesAt: null,
          endsAt: new Date(Date.now() - 1_000),
        },
      ],
    ] satisfies [string, Partial<Prisma.ExamSessionUncheckedCreateInput>][])(
      'says %s is closed to a student who never started',
      async (_name, data) => {
        const { token, participant } = await setup(data);

        const res = await read(token).expect(409);

        expect(res.body.error.code).toBe('EXAM_CLOSED');
        expect(await db.prisma.attempt.count({ where: { participantId: participant.id } })).toBe(0);
      },
    );

    it('is 404 in a live lobby', async () => {
      const { token } = await setup({
        mode: 'live',
        state: 'lobby',
        opensAt: null,
        closesAt: null,
      });

      expect((await read(token).expect(404)).body.error.code).toBe('NOT_FOUND');
    });

    it('still returns an attempt once the session has ended', async () => {
      const { token, session } = await setup();
      const { attempt } = studentAttemptSchema.parse((await start(token).expect(201)).body);
      await db.prisma.examSession.update({
        where: { id: session.id },
        data: { state: 'ended', endedAt: new Date() },
      });

      const body = studentAttemptSchema.parse((await read(token).expect(200)).body);

      expect(body.attempt.id).toBe(attempt.id);
    });

    it('shows student X only their own attempt, never student Y’s', async () => {
      const x = await setup();
      const y = await createParticipant(db.prisma, x.session.id);
      const yToken = tokens.signStudent({
        participantId: y.id,
        sessionId: x.session.id,
        tokenHash: y.tokenHash,
      });
      await start(x.token).expect(201);

      // Y is in the same session and has not started: X's attempt is not theirs to read.
      await read(yToken).expect(404);
      const yStarted = studentAttemptSchema.parse((await start(yToken).expect(201)).body);
      const xRead = studentAttemptSchema.parse((await read(x.token).expect(200)).body);
      expect(xRead.attempt.id).not.toBe(yStarted.attempt.id);
    });

    it('does not take a token signed for another session', async () => {
      const x = await setup();
      const other = await setup();
      await start(x.token).expect(201);
      // A participant id from one session with another session's id in the token.
      const forged = tokens.signStudent({
        participantId: x.participant.id,
        sessionId: other.session.id,
        tokenHash: x.participant.tokenHash,
      });

      const res = await read(forged).expect(401);

      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });
  });
});
