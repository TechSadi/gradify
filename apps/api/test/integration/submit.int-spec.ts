import { randomUUID } from 'node:crypto';
import {
  type AttemptResult,
  attemptResultSchema,
  ERROR_MESSAGES,
  type ServerEventPayloads,
  studentAttemptSchema,
  SUBMIT_RATE_LIMIT,
} from '@gradify/shared';
import type { Prisma } from '../../src/generated/prisma/client';
import { RATE_LIMIT_STORE, type RateLimitStore } from '../../src/lib/redis';
import { AttemptsService } from '../../src/modules/attempts/attempts.service';
import { TokensService } from '../../src/modules/auth/tokens';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { createExamSession, createParticipant, createVersion } from '../support/factories';
import { type ClientSocket, closeSockets, connectSocket, listenTestApp } from '../support/socket';

/** Route limits off, so one attempt can take 20 submits at once. Per-IP limits stay. */
const UNLIMITED: RateLimitStore = {
  hit: async () => ({ allowed: true, count: 1, retryAfterMs: 0 }),
  setFlag: async () => undefined,
  flagTtl: async () => null,
  del: async () => undefined,
};

/** A student in a scheduled, open session, with helpers for their attempt. */
async function joined(
  t: TestApp,
  db: TestDatabase,
  data: Partial<Prisma.ExamSessionUncheckedCreateInput> = {},
) {
  const tokens = t.app.get(TokensService);
  const exam = await createExamSession(db.prisma, data);
  const participant = await createParticipant(db.prisma, exam.session.id);
  const token = tokens.signStudent({
    participantId: participant.id,
    sessionId: exam.session.id,
    tokenHash: participant.tokenHash,
  });
  const [mcq, trueFalse, blank] = exam.snapshot.questions;
  if (!mcq || !trueFalse || !blank) throw new Error('The snapshot has three questions');
  return { ...exam, participant, token, mcq, trueFalse, blank };
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function startAttempt(t: TestApp, token: string): Promise<string> {
  const res = await t.http().post('/api/student/attempt/start').set(auth(token)).expect(201);
  return studentAttemptSchema.parse(res.body).attempt.id;
}

/**
 * Stores answers worth 4 of 5: multiple choice right (2), true/false wrong (0), the blank right
 * with other case and spaces (2).
 */
async function answerFourOfFive(
  db: TestDatabase,
  attemptId: string,
  ids: { mcq: string; trueFalse: string; blank: string },
) {
  await db.prisma.answer.createMany({
    data: [
      { attemptId, questionId: ids.mcq, response: { optionId: 'o2' }, clientSeq: 1 },
      { attemptId, questionId: ids.trueFalse, response: { value: false }, clientSeq: 2 },
      { attemptId, questionId: ids.blank, response: { text: '  A   Queue ' }, clientSeq: 3 },
    ],
  });
}

const submitAuditsOf = (db: TestDatabase, attemptId: string) =>
  db.prisma.auditLog.findMany({ where: { action: 'attempt.submitted', targetId: attemptId } });

describe('submit (REST)', () => {
  let db: TestDatabase;
  let t: TestApp;
  let url: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db);
    url = await listenTestApp(t);
  });
  afterEach(() => closeSockets());
  afterAll(async () => {
    closeSockets();
    await t.close();
    await db.close();
  });

  const submit = (token: string, body: unknown = { submitKey: randomUUID() }) =>
    t
      .http()
      .post('/api/student/attempt/submit')
      .set(auth(token))
      .send(body as object);
  const result = (token: string) => t.http().get('/api/student/attempt/result').set(auth(token));

  describe('POST /api/student/attempt/submit', () => {
    it('grades against the attempt’s version and stores the result', async () => {
      const s = await joined(t, db);
      const attemptId = await startAttempt(t, s.token);
      await answerFourOfFive(db, attemptId, {
        mcq: s.mcq.id,
        trueFalse: s.trueFalse.id,
        blank: s.blank.id,
      });
      const submitKey = randomUUID();
      const before = Date.now();

      const res = await submit(s.token, { submitKey }).expect(200);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({
        attemptId,
        reason: 'student',
        score: 4,
        maxScore: 5,
        percent: 80,
      });
      const stored = await db.prisma.attempt.findUniqueOrThrow({ where: { id: attemptId } });
      expect(stored).toMatchObject({ status: 'submitted', submitReason: 'student', submitKey });
      expect(Number(stored.score)).toBe(4);
      expect(stored.submittedAt?.getTime()).toBeGreaterThanOrEqual(before);
      const startedAt = stored.startedAt?.getTime() ?? 0;
      expect(stored.durationSec).toBe(
        Math.round(((stored.submittedAt?.getTime() ?? 0) - startedAt) / 1000),
      );
    });

    it('marks every stored answer right or wrong with its points', async () => {
      const s = await joined(t, db);
      const attemptId = await startAttempt(t, s.token);
      await answerFourOfFive(db, attemptId, {
        mcq: s.mcq.id,
        trueFalse: s.trueFalse.id,
        blank: s.blank.id,
      });

      await submit(s.token).expect(200);

      const answers = await db.prisma.answer.findMany({ where: { attemptId } });
      const byQuestion = Object.fromEntries(
        answers.map((a) => [a.questionId, [a.isCorrect, Number(a.pointsAwarded)]]),
      );
      expect(byQuestion).toEqual({
        [s.mcq.id]: [true, 2],
        [s.trueFalse.id]: [false, 0],
        [s.blank.id]: [true, 2],
      });
    });

    it('scores an attempt with no answers 0', async () => {
      const s = await joined(t, db);
      const attemptId = await startAttempt(t, s.token);

      const res = await submit(s.token).expect(200);

      expect(res.body).toEqual({ attemptId, reason: 'student', score: 0, maxScore: 5, percent: 0 });
    });

    it('keeps grading against the frozen version after a new one is published', async () => {
      const s = await joined(t, db);
      const attemptId = await startAttempt(t, s.token);
      await answerFourOfFive(db, attemptId, {
        mcq: s.mcq.id,
        trueFalse: s.trueFalse.id,
        blank: s.blank.id,
      });
      // Version 2 changes every answer key: o1, false, and only "stack".
      const changed = {
        ...s.snapshot,
        questions: s.snapshot.questions.map((question) => {
          if (question.type === 'mcq') return { ...question, correct: { optionId: 'o1' } };
          if (question.type === 'true_false') return { ...question, correct: { value: false } };
          return { ...question, correct: { accepted: ['stack'] } };
        }),
      };
      const v2 = await createVersion(db.prisma, s.exam, {
        versionNo: 2,
        snapshot: changed,
        totalPoints: 5,
      });
      await db.prisma.exam.update({ where: { id: s.exam.id }, data: { currentVersionId: v2.id } });

      const res = await submit(s.token).expect(200);

      expect(res.body).toMatchObject({ score: 4, percent: 80 });
    });

    it('says time_up when the deadline has passed, and counts time only up to it', async () => {
      const s = await joined(t, db);
      const attemptId = await startAttempt(t, s.token);
      const stored = await db.prisma.attempt.findUniqueOrThrow({ where: { id: attemptId } });
      const startedAt = stored.startedAt?.getTime() ?? 0;
      // Moved back: started 10 min ago, deadline 1 s ago (inside the grace).
      await db.prisma.attempt.update({
        where: { id: attemptId },
        data: {
          startedAt: new Date(startedAt - 600_000),
          deadlineAt: new Date(Date.now() - 1_000),
        },
      });
      const moved = await db.prisma.attempt.findUniqueOrThrow({ where: { id: attemptId } });

      const res = await submit(s.token).expect(200);

      expect(res.body).toMatchObject({ attemptId, reason: 'time_up' });
      const after = await db.prisma.attempt.findUniqueOrThrow({ where: { id: attemptId } });
      expect(after.submitReason).toBe('time_up');
      expect(after.durationSec).toBe(
        Math.round(((moved.deadlineAt?.getTime() ?? 0) - (moved.startedAt?.getTime() ?? 0)) / 1000),
      );
    });

    it('returns the stored result for another key on a submitted attempt, never an error', async () => {
      const s = await joined(t, db);
      const attemptId = await startAttempt(t, s.token);
      const first = randomUUID();
      const done = await submit(s.token, { submitKey: first }).expect(200);

      const again = await submit(s.token, { submitKey: randomUUID() }).expect(200);

      expect(again.body).toEqual(done.body);
      const stored = await db.prisma.attempt.findUniqueOrThrow({ where: { id: attemptId } });
      expect(stored.submitKey).toBe(first);
      expect(await submitAuditsOf(db, attemptId)).toHaveLength(1);
    });

    it('records one audit entry by the student, with the reason and no answers', async () => {
      const s = await joined(t, db);
      const attemptId = await startAttempt(t, s.token);

      await submit(s.token).expect(200);

      const [entry, ...more] = await submitAuditsOf(db, attemptId);
      expect(more).toEqual([]);
      expect(entry).toMatchObject({
        actorType: 'student',
        actorId: s.participant.id,
        targetType: 'attempt',
        targetId: attemptId,
        metadata: { reason: 'student', sessionId: s.session.id },
      });
    });

    it('refuses a body without a valid key, and changes nothing', async () => {
      const s = await joined(t, db);
      const attemptId = await startAttempt(t, s.token);

      for (const body of [
        {},
        { submitKey: '42' },
        { submitKey: randomUUID(), reason: 'student' },
      ]) {
        const res = await submit(s.token, body).expect(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }

      const stored = await db.prisma.attempt.findUniqueOrThrow({ where: { id: attemptId } });
      expect(stored.status).toBe('in_progress');
    });

    it('is 404 before the student started', async () => {
      const s = await joined(t, db);

      const res = await submit(s.token).expect(404);

      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('never submits or shows another participant’s attempt', async () => {
      const x = await joined(t, db);
      const xAttempt = await startAttempt(t, x.token);
      const y = await createParticipant(db.prisma, x.session.id);
      const yToken = t.app.get(TokensService).signStudent({
        participantId: y.id,
        sessionId: x.session.id,
        tokenHash: y.tokenHash,
      });

      await submit(yToken).expect(404);
      await result(yToken).expect(404);

      const stored = await db.prisma.attempt.findUniqueOrThrow({ where: { id: xAttempt } });
      expect(stored.status).toBe('in_progress');
    });

    it(`refuses submit number ${SUBMIT_RATE_LIMIT.max + 1} within a minute`, async () => {
      const s = await joined(t, db);
      await startAttempt(t, s.token);
      const submitKey = randomUUID();

      for (let i = 0; i < SUBMIT_RATE_LIMIT.max; i++) {
        // A new IP each time: the limit is per participant.
        await submit(s.token, { submitKey }).expect(200);
      }
      const res = await submit(s.token, { submitKey }).expect(429);

      expect(res.body.error).toEqual({
        code: 'RATE_LIMITED',
        message: ERROR_MESSAGES.RATE_LIMITED,
      });
      expect(res.headers['retry-after']).toBeDefined();
    });

    it('sends attempt:submitted to every tab of the student, and to no one else', async () => {
      const s = await joined(t, db);
      const attemptId = await startAttempt(t, s.token);
      const other = await joined(t, db);
      await startAttempt(t, other.token);
      const tabs = [await connectSocket(url, s.token), await connectSocket(url, s.token)];
      const stranger = await connectSocket(url, other.token);
      const strangerGot: unknown[] = [];
      stranger.on('attempt:submitted', (payload) => strangerGot.push(payload));
      const received = tabs.map(
        (tab: ClientSocket) =>
          new Promise<ServerEventPayloads['attempt:submitted']>((resolve) => {
            tab.once('attempt:submitted', resolve);
          }),
      );

      const res = await submit(s.token).expect(200);

      const payloads = await Promise.all(received);
      expect(payloads).toEqual([res.body, res.body]);
      expect(attemptResultSchema.parse(payloads[0])).toMatchObject({ attemptId });
      // A repeated submit changes nothing, so it sends nothing.
      const again = tabs.map(
        (tab) =>
          new Promise<boolean>((resolve) => {
            tab.once('attempt:submitted', () => resolve(true));
            setTimeout(() => resolve(false), 300);
          }),
      );
      await submit(s.token).expect(200);
      expect(await Promise.all(again)).toEqual([false, false]);
      expect(strangerGot).toEqual([]);
    });
  });

  describe('GET /api/student/attempt/result', () => {
    it('is 409 while the attempt is in progress', async () => {
      const s = await joined(t, db);
      await startAttempt(t, s.token);

      const res = await result(s.token).expect(409);

      expect(res.body.error).toEqual({
        code: 'ATTEMPT_IN_PROGRESS',
        message: ERROR_MESSAGES.ATTEMPT_IN_PROGRESS,
      });
    });

    it('returns the score only once submitted, and not for caching', async () => {
      const s = await joined(t, db);
      const attemptId = await startAttempt(t, s.token);
      await answerFourOfFive(db, attemptId, {
        mcq: s.mcq.id,
        trueFalse: s.trueFalse.id,
        blank: s.blank.id,
      });
      const submitted = await submit(s.token).expect(200);

      const res = await result(s.token).expect(200);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(Object.keys(res.body).sort()).toEqual(
        ['attemptId', 'maxScore', 'percent', 'reason', 'score'].sort(),
      );
      const body: AttemptResult = attemptResultSchema.parse(res.body);
      expect(body).toEqual(submitted.body);
      for (const secret of ['o2', 'queue', 'correct', 'isCorrect']) {
        expect(JSON.stringify(res.body)).not.toContain(secret);
      }
    });

    it('is 404 before the student started', async () => {
      const s = await joined(t, db);

      expect((await result(s.token).expect(404)).body.error.code).toBe('NOT_FOUND');
    });
  });
});

describe('submit (20 at once)', () => {
  let db: TestDatabase;
  let t: TestApp;

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db, {
      overrides: [{ provide: RATE_LIMIT_STORE, useValue: UNLIMITED }],
    });
  });
  afterAll(async () => {
    await t.close();
    await db.close();
  });

  it('produces one result: equal responses, one audit entry, submitted once', async () => {
    const s = await joined(t, db);
    const attemptId = await startAttempt(t, s.token);
    await answerFourOfFive(db, attemptId, {
      mcq: s.mcq.id,
      trueFalse: s.trueFalse.id,
      blank: s.blank.id,
    });
    const submitKey = randomUUID();

    const responses = await Promise.all(
      Array.from({ length: 20 }, () =>
        t.http().post('/api/student/attempt/submit').set(auth(s.token)).send({ submitKey }),
      ),
    );

    expect(responses.map(({ status }) => status)).toEqual(Array(20).fill(200));
    const expected = { attemptId, reason: 'student', score: 4, maxScore: 5, percent: 80 };
    for (const { body } of responses) expect(body).toEqual(expected);
    expect(await submitAuditsOf(db, attemptId)).toHaveLength(1);
    const stored = await db.prisma.attempt.findUniqueOrThrow({ where: { id: attemptId } });
    expect(stored).toMatchObject({ status: 'submitted', submitKey });
    expect(Number(stored.score)).toBe(4);
  });

  it('gives a submit and the deadline timer at the same moment one result', async () => {
    const s = await joined(t, db);
    const attemptId = await startAttempt(t, s.token);
    await db.prisma.attempt.update({
      where: { id: attemptId },
      data: { deadlineAt: new Date(Date.now() - 60_000) },
    });
    const attempts = t.app.get(AttemptsService);

    const [rest, ...system] = await Promise.all([
      t
        .http()
        .post('/api/student/attempt/submit')
        .set(auth(s.token))
        .send({ submitKey: randomUUID() }),
      ...Array.from({ length: 5 }, () => attempts.finalize(attemptId, 'time_up')),
    ]);

    expect(rest?.status).toBe(200);
    for (const outcome of system) expect(outcome.result).toEqual(rest?.body);
    expect(system.filter(({ transitioned }) => transitioned).length).toBeLessThanOrEqual(1);
    expect(await submitAuditsOf(db, attemptId)).toHaveLength(1);
  });
});
