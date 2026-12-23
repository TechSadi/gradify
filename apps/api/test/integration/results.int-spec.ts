import { randomUUID } from 'node:crypto';
import { sessionResultsSchema, studentAttemptSchema } from '@gradify/shared';
import { DEMO_EMAIL, seedDemo } from '../../prisma/seed/demo';
import { AnalyticsService } from '../../src/modules/analytics/analytics.service';
import { TokensService } from '../../src/modules/auth/tokens';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import {
  createAttempt,
  createExamSession,
  createParticipant,
  createTeacher,
} from '../support/factories';

const NOW = new Date('2026-12-10T08:00:00Z');

/** Keys that would mean answers, answer keys or a student's responses reached the teacher. */
const FORBIDDEN_KEYS =
  /^(response|responses|correct|isCorrect|accepted|explanation|answers?|matchRules|options|score|scores|participantId|name)$/i;

function keysOf(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) keysOf(item, found);
  } else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      found.push(key);
      keysOf(item, found);
    }
  }
  return found;
}

describe('GET /api/sessions/:id/results', () => {
  let db: TestDatabase;
  let t: TestApp;
  let tokens: TokensService;

  beforeAll(async () => {
    db = await createTestDatabase();
    await seedDemo(db.prisma, NOW);
    t = await createTestApp(db);
    tokens = t.app.get(TokensService);
  });
  afterAll(async () => {
    await t.close();
    await db.close();
  });

  const tokenOf = (teacher: { id: string; sessionVersion: number }) => tokens.signAccess(teacher);
  const get = (sessionId: string, token?: string) => {
    const req = t.http().get(`/api/sessions/${sessionId}/results`);
    return token === undefined ? req : req.set('Authorization', `Bearer ${token}`);
  };
  const demo = async () => {
    const teacher = await db.prisma.user.findUniqueOrThrow({ where: { email: DEMO_EMAIL } });
    const session = await db.prisma.examSession.findFirstOrThrow({
      where: { joinCode: '482913', ownerId: teacher.id },
    });
    return { token: tokenOf(teacher), session };
  };
  const statsRow = (sessionId: string) =>
    db.prisma.sessionStats.findUnique({ where: { sessionId } });

  describe('on the seeded Quiz 3 (38 students, 15 questions of 1 point)', () => {
    it('matches the mockup', async () => {
      const { token, session } = await demo();

      const res = await get(session.id, token).expect(200);
      const results = sessionResultsSchema.parse(res.body);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(results.session).toEqual({
        id: session.id,
        examTitle: 'Data Structures — Quiz 3',
        mode: 'live',
        state: 'ended',
        versionNo: 1,
        endedAt: session.endedAt?.toISOString(),
      });
      expect(results.summary).toEqual({
        submitted: 38,
        participants: 38,
        averagePercent: 71,
        medianPercent: 73,
        highestPercent: 100,
        averageDurationSec: 789,
      });
      expect(results.distribution).toEqual([0, 1, 2, 0, 0, 1, 11, 6, 14, 3]);
    });

    it('lists the questions in order, with the share that got each right', async () => {
      const { token, session } = await demo();
      const version = await db.prisma.examVersion.findUniqueOrThrow({
        where: { id: session.versionId },
      });
      const snapshot = version.snapshot as { questions: { id: string; stem: string }[] };
      const answers = await db.prisma.answer.groupBy({
        by: ['questionId'],
        where: { isCorrect: true, attempt: { sessionId: session.id } },
        _count: { _all: true },
      });
      const correct = new Map(answers.map(({ questionId, _count }) => [questionId, _count._all]));

      const results = sessionResultsSchema.parse((await get(session.id, token).expect(200)).body);

      expect(results.questions).toHaveLength(15);
      expect(results.questions).toEqual(
        snapshot.questions.map(({ id }, index) => ({
          questionId: id,
          position: index + 1,
          title: expect.any(String) as unknown as string,
          percentCorrect: Math.round(((correct.get(id) ?? 0) * 100) / 38),
        })),
      );
      expect(results.questions[0]?.title).toBe(snapshot.questions[0]?.stem.replace(/\s+/g, ' '));
    });

    it('sends aggregates only: no answers, answer keys or names', async () => {
      const { token, session } = await demo();

      const res = await get(session.id, token).expect(200);

      expect(keysOf(res.body).filter((key) => FORBIDDEN_KEYS.test(key))).toEqual([]);
    });
  });

  describe('the session_stats cache', () => {
    it('is written by the first request and rebuilt once a new submit makes it stale', async () => {
      const { teacher, session } = await createExamSession(db.prisma);
      const token = tokenOf(teacher);
      expect(await statsRow(session.id)).toBeNull();

      const first = sessionResultsSchema.parse((await get(session.id, token).expect(200)).body);
      const written = await statsRow(session.id);

      expect(first.summary).toEqual({
        submitted: 0,
        participants: 0,
        averagePercent: null,
        medianPercent: null,
        highestPercent: null,
        averageDurationSec: null,
      });
      expect(first.distribution).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
      expect(first.questions.map(({ percentCorrect }) => percentCorrect)).toEqual([
        null,
        null,
        null,
      ]);
      expect(written?.computedAt.toISOString()).toBe(first.computedAt);

      // Nothing changed: read from the cache.
      const again = sessionResultsSchema.parse((await get(session.id, token).expect(200)).body);
      expect(again.computedAt).toBe(first.computedAt);

      await createAttempt(db.prisma, session, {
        status: 'submitted',
        startedAt: new Date(Date.now() - 600_000),
        submittedAt: new Date(),
        score: 4,
        maxScore: 5,
        durationSec: 600,
      });
      const rebuilt = sessionResultsSchema.parse((await get(session.id, token).expect(200)).body);

      expect(rebuilt.summary).toEqual({
        submitted: 1,
        participants: 1,
        averagePercent: 80,
        medianPercent: 80,
        highestPercent: 80,
        averageDurationSec: 600,
      });
      expect(rebuilt.distribution).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 1, 0]);
      expect((await statsRow(session.id))?.computedAt.toISOString()).toBe(rebuilt.computedAt);
    });

    it('counts a student who joins while the session runs', async () => {
      const { teacher, session } = await createExamSession(db.prisma);
      const token = tokenOf(teacher);
      await get(session.id, token).expect(200);

      await createParticipant(db.prisma, session.id);
      const res = sessionResultsSchema.parse((await get(session.id, token).expect(200)).body);

      expect(res.summary.participants).toBe(1);
      expect(res.summary.submitted).toBe(0);
    });

    it('is rebuilt in the background after a student submits', async () => {
      const exam = await createExamSession(db.prisma);
      const participant = await createParticipant(db.prisma, exam.session.id);
      const studentToken = tokens.signStudent({
        participantId: participant.id,
        sessionId: exam.session.id,
        tokenHash: participant.tokenHash,
      });
      const auth = { Authorization: `Bearer ${studentToken}` };
      const started = await t.http().post('/api/student/attempt/start').set(auth).expect(201);
      const attemptId = studentAttemptSchema.parse(started.body).attempt.id;
      const [mcq] = exam.snapshot.questions;
      await db.prisma.answer.create({
        data: { attemptId, questionId: mcq!.id, response: { optionId: 'o2' }, clientSeq: 1 },
      });

      await t
        .http()
        .post('/api/student/attempt/submit')
        .set(auth)
        .send({ submitKey: randomUUID() })
        .expect(200);
      await t.app.get(AnalyticsService).settled();

      const row = await statsRow(exam.session.id);
      expect(row).not.toBeNull();
      const results = sessionResultsSchema.parse(
        (await get(exam.session.id, tokenOf(exam.teacher)).expect(200)).body,
      );
      // Read from what the background rebuild wrote: nothing changed since.
      expect(results.computedAt).toBe(row?.computedAt.toISOString());
      expect(results.summary).toMatchObject({ submitted: 1, participants: 1, highestPercent: 40 });
      expect(results.questions.map(({ percentCorrect }) => percentCorrect)).toEqual([100, 0, 0]);
    });
  });

  describe('access', () => {
    it('hides another teacher’s session', async () => {
      const { session } = await demo();
      const other = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });

      const res = await get(session.id, tokenOf(other)).expect(404);

      expect(res.body.error).toEqual({ code: 'NOT_FOUND', message: 'We couldn’t find that.' });
    });

    it('needs a signed-in teacher', async () => {
      const { session } = await demo();

      const res = await get(session.id).expect(401);

      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('refuses an id that is not a UUID', async () => {
      const { token } = await demo();

      await get('not-a-uuid', token).expect(400);
    });

    it('answers 404 for a session that does not exist', async () => {
      const { token } = await demo();

      await get(randomUUID(), token).expect(404);
    });
  });
});
