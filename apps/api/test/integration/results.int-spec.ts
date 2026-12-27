import { randomUUID } from 'node:crypto';
import {
  participantDetailsSchema,
  sessionResultsSchema,
  sessionStudentsSchema,
  sessionTrendsSchema,
  studentAttemptSchema,
  TIMELINE_EVENT_TYPES,
} from '@gradify/shared';
import { DEMO_EMAIL, seedDemo } from '../../prisma/seed/demo';
import { SESSION_START_SEC, STUDENTS } from '../../prisma/seed/students';
import { AnalyticsService } from '../../src/modules/analytics/analytics.service';
import { TokensService } from '../../src/modules/auth/tokens';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import {
  createAttempt,
  createExamSession,
  createParticipant,
  createSession,
  createTeacher,
  createVersion,
  DEFAULT_SESSION_SETTINGS,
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
      const snapshot = version.snapshot as {
        questions: { id: string; stem: string; type: string }[];
      };
      const answers = await db.prisma.answer.groupBy({
        by: ['questionId'],
        where: { isCorrect: true, attempt: { sessionId: session.id } },
        _count: { _all: true },
      });
      const correct = new Map(answers.map(({ questionId, _count }) => [questionId, _count._all]));

      const results = sessionResultsSchema.parse((await get(session.id, token).expect(200)).body);

      expect(results.questions).toHaveLength(15);
      expect(results.questions).toEqual(
        snapshot.questions.map(({ id, type }, index) => ({
          questionId: id,
          position: index + 1,
          title: expect.any(String) as unknown as string,
          type,
          percentCorrect: Math.round(((correct.get(id) ?? 0) * 100) / 38),
          // 38 submissions: enough for the discrimination index.
          discrimination: expect.any(Number) as unknown as number,
          averageTimeSec: expect.any(Number) as unknown as number,
          commonWrongAnswer: expect.anything() as unknown as string | null,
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

describe('question analytics, students and trends', () => {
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

  const tokenOf = (teacher: { id: string; sessionVersion: number }) => tokens.signAccess(teacher);
  const getJson = (path: string, token?: string) => {
    const req = t.http().get(path);
    return token === undefined ? req : req.set('Authorization', `Bearer ${token}`);
  };
  const ended = {
    mode: 'live' as const,
    state: 'ended' as const,
    startedAt: new Date(Date.now() - 3_600_000),
    endedAt: new Date(),
  };

  /** A submitted attempt of a named student, with its answers. */
  async function submitted(
    session: { id: string; versionId: string },
    name: string,
    score: number,
    answers: {
      questionId: string;
      response: object;
      isCorrect: boolean;
      timeSpentMs?: number;
    }[] = [],
    data: {
      durationSec?: number;
      submitReason?: 'student' | 'time_up';
      violationCount?: number;
    } = {},
  ) {
    const attempt = await createAttempt(db.prisma, session, {
      status: 'submitted',
      startedAt: new Date(Date.now() - 900_000),
      submittedAt: new Date(),
      score,
      maxScore: 5,
      durationSec: data.durationSec ?? 600,
      submitReason: data.submitReason ?? 'student',
      violationCount: data.violationCount ?? 0,
    });
    await db.prisma.participant.update({
      where: { id: attempt.participantId },
      data: { name, nameKey: name.toLowerCase() },
    });
    for (const [index, answer] of answers.entries()) {
      await db.prisma.answer.create({
        data: {
          attemptId: attempt.id,
          questionId: answer.questionId,
          response: answer.response,
          isCorrect: answer.isCorrect,
          timeSpentMs: answer.timeSpentMs ?? 0,
          clientSeq: index + 1,
        },
      });
    }
    return attempt;
  }

  describe('GET /api/sessions/:id/results, per question', () => {
    it('gives the type, average time and most common wrong answer as aggregates', async () => {
      const { teacher, session, snapshot } = await createExamSession(db.prisma, ended);
      const [mcq, tf, blank] = snapshot.questions;
      await submitted(session, 'Aminata K.', 5, [
        { questionId: mcq!.id, response: { optionId: 'o2' }, isCorrect: true, timeSpentMs: 20_000 },
        { questionId: tf!.id, response: { value: true }, isCorrect: true },
        { questionId: blank!.id, response: { text: 'n/2' }, isCorrect: false },
      ]);
      await submitted(session, 'Moussa D.', 2, [
        {
          questionId: mcq!.id,
          response: { optionId: 'o3' },
          isCorrect: false,
          timeSpentMs: 40_000,
        },
        { questionId: tf!.id, response: { value: false }, isCorrect: false },
        { questionId: blank!.id, response: { text: 'N/2 ' }, isCorrect: false },
      ]);
      await submitted(session, 'Fatou S.', 1, [
        { questionId: blank!.id, response: { text: 'zebra-only-me' }, isCorrect: false },
      ]);

      const res = await getJson(`/api/sessions/${session.id}/results`, tokenOf(teacher)).expect(
        200,
      );
      const { questions } = sessionResultsSchema.parse(res.body);

      expect(questions).toEqual([
        expect.objectContaining({
          type: 'mcq',
          percentCorrect: 33,
          discrimination: null,
          averageTimeSec: 30,
          commonWrongAnswer: 'Heap',
        }),
        expect.objectContaining({
          type: 'true_false',
          percentCorrect: 33,
          commonWrongAnswer: 'False',
        }),
        // Two students typed n/2; one student's own words are never shown.
        expect.objectContaining({
          type: 'fill_blank',
          percentCorrect: 0,
          commonWrongAnswer: 'n/2',
        }),
      ]);
      expect(JSON.stringify(res.body)).not.toContain('zebra-only-me');
    });

    it('hides a typed wrong answer only one student gave', async () => {
      const { teacher, session, snapshot } = await createExamSession(db.prisma, ended);
      const blank = snapshot.questions[2]!;
      await submitted(session, 'A', 0, [
        { questionId: blank.id, response: { text: 'stack' }, isCorrect: false },
      ]);
      await submitted(session, 'B', 0, [
        { questionId: blank.id, response: { text: 'heap' }, isCorrect: false },
      ]);

      const res = await getJson(`/api/sessions/${session.id}/results`, tokenOf(teacher)).expect(
        200,
      );

      expect(sessionResultsSchema.parse(res.body).questions[2]?.commonWrongAnswer).toBeNull();
    });
  });

  describe('GET /api/sessions/:id/students', () => {
    const path = (id: string) => `/api/sessions/${id}/students`;

    it('lists every participant, ranked by score with ties sharing a rank', async () => {
      const { teacher, session } = await createExamSession(db.prisma, ended);
      await submitted(session, 'Cheikh T.', 3, [], { durationSec: 900, submitReason: 'time_up' });
      await submitted(session, 'Aminata K.', 5, [], { durationSec: 662 });
      await submitted(session, 'Awa B.', 3, [], { violationCount: 2 });
      await submitted(session, 'Moussa D.', 4.5);
      const waiting = await createAttempt(db.prisma, session, { status: 'in_progress' });
      const joined = await createParticipant(db.prisma, session.id);

      const res = await getJson(path(session.id), tokenOf(teacher)).expect(200);
      const { students } = sessionStudentsSchema.parse(res.body);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(students.map(({ name, rank }) => [name, rank])).toEqual([
        ['Aminata K.', 1],
        ['Moussa D.', 2],
        ['Awa B.', 3],
        ['Cheikh T.', 3],
        [expect.any(String), null],
        [joined.name, null],
      ]);
      expect(students[0]).toEqual({
        participantId: expect.any(String) as unknown as string,
        name: 'Aminata K.',
        status: 'submitted',
        score: 5,
        maxScore: 5,
        percent: 100,
        durationSec: 662,
        submitReason: 'student',
        rank: 1,
        flagCount: 0,
        noFullscreen: false,
      });
      expect(students[1]).toMatchObject({ score: 4.5, percent: 90 });
      expect(students[2]).toMatchObject({ flagCount: 2, noFullscreen: false });
      expect(students[3]).toMatchObject({ submitReason: 'time_up', durationSec: 900 });
      expect(students[4]).toMatchObject({
        participantId: waiting.participantId,
        status: 'in_progress',
        score: null,
        maxScore: null,
        percent: null,
        durationSec: null,
        submitReason: null,
        rank: null,
      });
      expect(students[5]).toMatchObject({ status: 'not_started', flagCount: 0 });
    });

    it('counts other devices as flags, and tells who had no full screen', async () => {
      const { teacher, session } = await createExamSession(db.prisma, ended);
      const both = await submitted(session, 'Both', 5, [], { violationCount: 1 });
      const device = await submitted(session, 'Device', 4);
      const phone = await submitted(session, 'Phone', 3);
      const pasted = await submitted(session, 'Pasted', 2);
      const at = new Date();
      await db.prisma.integrityEvent.createMany({
        data: [
          { attemptId: both.id, type: 'tab_hidden', at },
          { attemptId: both.id, type: 'multiple_devices', at },
          { attemptId: both.id, type: 'multiple_devices', at },
          { attemptId: both.id, type: 'fullscreen_unsupported', at },
          { attemptId: device.id, type: 'multiple_devices', at, details: { pairHash: 'x' } },
          { attemptId: phone.id, type: 'fullscreen_unsupported', at },
          { attemptId: pasted.id, type: 'paste_blocked', at },
        ],
      });

      const res = await getJson(path(session.id), tokenOf(teacher)).expect(200);

      const { students } = sessionStudentsSchema.parse(res.body);
      expect(
        students.map(({ name, flagCount, noFullscreen }) => [name, flagCount, noFullscreen]),
      ).toEqual([
        ['Both', 3, true],
        ['Device', 1, false],
        ['Phone', 0, true],
        ['Pasted', 0, false],
      ]);
    });

    it('never sends a student’s answers', async () => {
      const { teacher, session, snapshot } = await createExamSession(db.prisma, ended);
      await submitted(session, 'Aminata K.', 2, [
        {
          questionId: snapshot.questions[2]!.id,
          response: { text: 'zebra-secret' },
          isCorrect: false,
          timeSpentMs: 5_000,
        },
      ]);

      const res = await getJson(path(session.id), tokenOf(teacher)).expect(200);

      const keys = keysOf(res.body);
      for (const key of [
        'response',
        'answers',
        'answer',
        'isCorrect',
        'questionId',
        'timeSpentMs',
        'pointsAwarded',
      ]) {
        expect(keys).not.toContain(key);
      }
      expect(JSON.stringify(res.body)).not.toContain('zebra-secret');
    });

    it('hides another teacher’s session and checks the id', async () => {
      const { session } = await createExamSession(db.prisma, ended);
      const other = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });

      await getJson(path(session.id), tokenOf(other)).expect(404);
      await getJson(path('not-a-uuid'), tokenOf(other)).expect(400);
      await getJson(path(session.id)).expect(401);
    });
  });

  describe('GET /api/sessions/:id/trends', () => {
    const path = (id: string) => `/api/sessions/${id}/trends`;

    it('compares the sessions of the same exam, newest first', async () => {
      const first = await createExamSession(db.prisma, {
        ...ended,
        startedAt: new Date('2026-11-01T09:00:00Z'),
        createdAt: new Date('2026-11-01T08:00:00Z'),
      });
      await submitted(first.session, 'A', 2);
      await submitted(first.session, 'B', 4);
      const version2 = await createVersion(db.prisma, first.exam, { versionNo: 2 });
      const second = await createSession(db.prisma, version2, {
        ...ended,
        startedAt: new Date('2026-12-01T09:00:00Z'),
        createdAt: new Date('2026-12-01T08:00:00Z'),
      });
      await submitted(second, 'C', 5);
      await submitted(second, 'D', 4);
      await submitted(second, 'E', 1);
      // Not started yet: no average.
      const third = await createSession(db.prisma, version2, { state: 'lobby' });
      // Another teacher's exam is never mixed in.
      await createExamSession(db.prisma, ended);

      const res = await getJson(path(second.id), tokenOf(first.teacher)).expect(200);
      const { sessions } = sessionTrendsSchema.parse(res.body);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(sessions).toEqual([
        {
          sessionId: third.id,
          date: third.createdAt.toISOString(),
          versionNo: 2,
          submitted: 0,
          average: null,
          median: null,
          current: false,
        },
        {
          sessionId: second.id,
          date: '2026-12-01T09:00:00.000Z',
          versionNo: 2,
          submitted: 3,
          average: 67,
          median: 80,
          current: true,
        },
        {
          sessionId: first.session.id,
          date: '2026-11-01T09:00:00.000Z',
          versionNo: 1,
          submitted: 2,
          average: 60,
          median: 60,
          current: false,
        },
      ]);
    });

    it('hides another teacher’s session and checks the id', async () => {
      const { session } = await createExamSession(db.prisma, ended);
      const other = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });

      await getJson(path(session.id), tokenOf(other)).expect(404);
      await getJson(path('not-a-uuid'), tokenOf(other)).expect(400);
      await getJson(path(session.id)).expect(401);
    });
  });
});

describe('GET /api/sessions/:id/participants/:pid', () => {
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
  const get = (sessionId: string, participantId: string, token?: string) => {
    const req = t.http().get(`/api/sessions/${sessionId}/participants/${participantId}`);
    return token === undefined ? req : req.set('Authorization', `Bearer ${token}`);
  };
  /** The seeded Quiz 3 and one of its students, by name. */
  const demo = async (name = 'Aminata Diallo') => {
    const teacher = await db.prisma.user.findUniqueOrThrow({ where: { email: DEMO_EMAIL } });
    const session = await db.prisma.examSession.findFirstOrThrow({
      where: { joinCode: '482913', ownerId: teacher.id },
    });
    const participant = await db.prisma.participant.findFirstOrThrow({
      where: { sessionId: session.id, name },
    });
    return { teacher, token: tokenOf(teacher), session, participant };
  };
  /** 14:00 UTC on the day of the seeded session (seed/demo.ts, createClosedQuiz). */
  const twoPmOf = (session: { startedAt: Date | null }) =>
    session.startedAt!.getTime() - SESSION_START_SEC * 1000;
  const seeded = (name: string) => STUDENTS.find((student) => student.name === name)!;

  describe('on the seeded Quiz 3', () => {
    it('matches the mockup for Aminata Diallo', async () => {
      const { token, session, participant } = await demo();
      const aminata = seeded('Aminata Diallo');
      const twoPm = twoPmOf(session);
      const startedAt = twoPm + aminata.startSec * 1000;

      const res = await get(session.id, participant.id, token).expect(200);
      const details = participantDetailsSchema.parse(res.body);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(details).toEqual({
        participantId: participant.id,
        name: 'Aminata Diallo',
        joinCode: '482913',
        status: 'submitted',
        score: 13,
        maxScore: 15,
        // 13 / 15 = 86.67 %, rounded like the Students tab.
        percent: 87,
        startedAt: new Date(startedAt).toISOString(),
        submittedAt: new Date(startedAt + 688_000).toISOString(),
        durationSec: 688,
        submitReason: 'student',
        // Behind 15, 14 and 14; the other three 13s share the rank.
        rank: 4,
        rankedCount: 38,
        monitoring: 'strict',
        flagCount: 2,
        events: [
          {
            type: 'tab_hidden',
            at: new Date(twoPm + 5 * 60_000).toISOString(),
            durationMs: 9000,
          },
          {
            type: 'fullscreen_exit',
            at: new Date(twoPm + 9 * 60_000).toISOString(),
            durationMs: 4000,
          },
        ],
      });
      // Started 14:01 and submitted 14:12, as in the mockup (the seed works in UTC).
      expect(details.startedAt?.slice(11, 19)).toBe('14:01:00');
      expect(details.submittedAt?.slice(11, 19)).toBe('14:12:28');
      expect(aminata.durationSec).toBe(688);
    });

    it('says when time ran out', async () => {
      const { token, session, participant } = await demo('Awa Ba');

      const details = participantDetailsSchema.parse(
        (await get(session.id, participant.id, token).expect(200)).body,
      );

      expect(details).toMatchObject({
        submitReason: 'time_up',
        durationSec: 900,
        flagCount: 0,
        events: [],
      });
    });

    it('has no times, score or rank for a student who has not started', async () => {
      const { token, session } = await demo();
      const joined = await createParticipant(db.prisma, session.id);

      const details = participantDetailsSchema.parse(
        (await get(session.id, joined.id, token).expect(200)).body,
      );

      expect(details).toEqual({
        participantId: joined.id,
        name: joined.name,
        joinCode: '482913',
        status: 'not_started',
        score: null,
        maxScore: 15,
        percent: null,
        startedAt: null,
        submittedAt: null,
        durationSec: null,
        submitReason: null,
        rank: null,
        rankedCount: 38,
        monitoring: 'strict',
        flagCount: 0,
        events: [],
      });
      await db.prisma.participant.delete({ where: { id: joined.id } });
    });
  });

  describe('with a fresh session', () => {
    const ended = {
      mode: 'live' as const,
      state: 'ended' as const,
      startedAt: new Date(Date.now() - 3_600_000),
      endedAt: new Date(),
    };

    it('lists every monitoring event, flag or not, oldest first', async () => {
      const { teacher, session } = await createExamSession(db.prisma, ended);
      const startedAt = new Date(Date.now() - 900_000);
      const attempt = await createAttempt(db.prisma, session, {
        status: 'in_progress',
        startedAt,
        maxScore: 5,
        violationCount: 3,
      });
      const at = (sec: number) => new Date(startedAt.getTime() + sec * 1000);
      await db.prisma.integrityEvent.createMany({
        data: [
          { attemptId: attempt.id, type: 'window_blur', at: at(60), durationMs: null },
          { attemptId: attempt.id, type: 'copy_blocked', at: at(30) },
          { attemptId: attempt.id, type: 'paste_blocked', at: at(70) },
          { attemptId: attempt.id, type: 'context_menu_blocked', at: at(80) },
          { attemptId: attempt.id, type: 'fullscreen_unsupported', at: at(1) },
          { attemptId: attempt.id, type: 'fullscreen_exit', at: at(50), durationMs: 400 },
          { attemptId: attempt.id, type: 'reconnected', at: at(45) },
          {
            attemptId: attempt.id,
            type: 'multiple_devices',
            at: at(40),
            details: { difference: 'user_agent', pairHash: 'secret-hash' },
          },
          { attemptId: attempt.id, type: 'tab_hidden', at: at(20), durationMs: 3000 },
        ],
      });

      const res = await get(session.id, attempt.participantId, tokenOf(teacher)).expect(200);
      const details = participantDetailsSchema.parse(res.body);

      expect(details).toMatchObject({
        status: 'in_progress',
        score: null,
        maxScore: 5,
        startedAt: startedAt.toISOString(),
        submittedAt: null,
        rank: null,
        rankedCount: 0,
        monitoring: 'standard',
        // Three violations and the other device.
        flagCount: 4,
      });
      expect(details.events).toEqual([
        { type: 'fullscreen_unsupported', at: at(1).toISOString(), durationMs: null },
        { type: 'tab_hidden', at: at(20).toISOString(), durationMs: 3000 },
        { type: 'copy_blocked', at: at(30).toISOString(), durationMs: null },
        { type: 'multiple_devices', at: at(40).toISOString(), durationMs: null },
        { type: 'fullscreen_exit', at: at(50).toISOString(), durationMs: 400 },
        { type: 'window_blur', at: at(60).toISOString(), durationMs: null },
        { type: 'paste_blocked', at: at(70).toISOString(), durationMs: null },
        { type: 'context_menu_blocked', at: at(80).toISOString(), durationMs: null },
      ]);
      expect(details.events.map(({ type }) => type).sort()).toEqual(
        [...TIMELINE_EVENT_TYPES].sort(),
      );
      expect(JSON.stringify(res.body)).not.toMatch(/details|pairHash|secret-hash|difference/);
    });

    it('keeps events of the same moment in the order they were stored', async () => {
      const { teacher, session } = await createExamSession(db.prisma, ended);
      const attempt = await createAttempt(db.prisma, session);
      const types = ['window_blur', 'tab_hidden', 'copy_blocked'] as const;
      const at = new Date();
      for (const type of types) {
        await db.prisma.integrityEvent.create({ data: { attemptId: attempt.id, type, at } });
      }

      const res = await get(session.id, attempt.participantId, tokenOf(teacher)).expect(200);

      const { events } = participantDetailsSchema.parse(res.body);
      expect(events.map(({ type }) => type)).toEqual(types);
    });

    it.each(['off', 'standard', 'strict'] as const)(
      'tells that monitoring was %s',
      async (monitoring) => {
        const { teacher, session } = await createExamSession(db.prisma, {
          ...ended,
          settings: { ...DEFAULT_SESSION_SETTINGS, monitoring },
        });
        const joined = await createParticipant(db.prisma, session.id);

        const res = await get(session.id, joined.id, tokenOf(teacher)).expect(200);

        expect(participantDetailsSchema.parse(res.body)).toMatchObject({
          monitoring,
          flagCount: 0,
          events: [],
        });
      },
    );

    it('never sends a student’s answers', async () => {
      const { teacher, session, snapshot } = await createExamSession(db.prisma, ended);
      const attempt = await createAttempt(db.prisma, session, {
        status: 'submitted',
        startedAt: new Date(Date.now() - 900_000),
        submittedAt: new Date(),
        score: 2,
        maxScore: 5,
        durationSec: 600,
        submitReason: 'student',
      });
      await db.prisma.answer.create({
        data: {
          attemptId: attempt.id,
          questionId: snapshot.questions[2]!.id,
          response: { text: 'zebra-secret' },
          isCorrect: false,
          timeSpentMs: 5_000,
          pointsAwarded: 0,
          clientSeq: 1,
        },
      });

      const res = await get(session.id, attempt.participantId, tokenOf(teacher)).expect(200);

      expect(participantDetailsSchema.parse(res.body)).toMatchObject({ rank: 1, rankedCount: 1 });
      const keys = keysOf(res.body);
      for (const key of [
        'response',
        'answers',
        'answer',
        'isCorrect',
        'questionId',
        'timeSpentMs',
        'pointsAwarded',
      ]) {
        expect(keys).not.toContain(key);
      }
      expect(JSON.stringify(res.body)).not.toContain('zebra-secret');
    });
  });

  describe('access', () => {
    it('hides a participant of another session, even one of the same teacher', async () => {
      const { token, teacher } = await demo();
      const other = await db.prisma.examSession.findFirstOrThrow({
        where: { joinCode: '271604', ownerId: teacher.id },
      });
      const { session } = await demo();
      const elsewhere = await db.prisma.participant.findFirstOrThrow({
        where: { sessionId: other.id },
      });

      const res = await get(session.id, elsewhere.id, token).expect(404);

      expect(res.body.error).toEqual({ code: 'NOT_FOUND', message: 'We couldn’t find that.' });
      await get(session.id, randomUUID(), token).expect(404);
    });

    it('hides another teacher’s session', async () => {
      const { session, participant } = await demo();
      const other = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });

      const res = await get(session.id, participant.id, tokenOf(other)).expect(404);

      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('needs a signed-in teacher', async () => {
      const { session, participant } = await demo();

      const res = await get(session.id, participant.id).expect(401);

      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('refuses ids that are not UUIDs', async () => {
      const { token, session, participant } = await demo();

      await get('not-a-uuid', participant.id, token).expect(400);
      await get(session.id, 'not-a-uuid', token).expect(400);
    });
  });
});
