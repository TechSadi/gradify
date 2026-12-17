import { DEFAULT_DELIVERY, examDetailSchema, examListSchema, examSchema } from '@gradify/shared';
import type { Prisma } from '../../src/generated/prisma/client';
import { TokensService } from '../../src/modules/auth/tokens';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import {
  createAttempt,
  createExam,
  createHistory,
  createQuestion,
  createSession,
  createTeacher,
  createVersion,
} from '../support/factories';

const HOUR_MS = 3_600_000;
const UNKNOWN_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b';

const fromNow = (hours: number) => new Date(Date.now() + hours * HOUR_MS);

describe('/api/exams', () => {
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

  /** A verified teacher and a client signed in as them. */
  const signedIn = async () => {
    const teacher = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });
    const api = t.http().set('Authorization', `Bearer ${tokens.signAccess(teacher)}`);
    return { teacher, api };
  };
  const stored = (id: string) => db.prisma.exam.findUniqueOrThrow({ where: { id } });

  /** A published exam with one session. */
  const published = async (
    ownerId: string,
    sessionData: Partial<Prisma.ExamSessionUncheckedCreateInput>,
    title = 'Published exam',
  ) => {
    const exam = await createExam(db.prisma, ownerId, {
      title,
      status: 'published',
      draftRevision: 1,
      lastPublishedRevision: 1,
    });
    const version = await createVersion(db.prisma, exam);
    await db.prisma.exam.update({
      where: { id: exam.id },
      data: { currentVersionId: version.id },
    });
    return { exam, version, session: await createSession(db.prisma, version, sessionData) };
  };

  describe('POST /', () => {
    it('creates a draft', async () => {
      const { teacher, api } = await signedIn();

      const res = await api
        .post('/api/exams')
        .send({
          title: ' Data Structures — Quiz 3 ',
          course: 'CS 201',
          instructions: 'No calculators.',
          timeLimitSec: 900,
        })
        .expect(201);

      expect(examSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toMatchObject({
        title: 'Data Structures — Quiz 3',
        course: 'CS 201',
        timeLimitSec: 900,
        status: 'draft',
        questionCount: 0,
        session: null,
      });
      expect(res.headers['cache-control']).toBe('no-store');
      expect(await stored(res.body.id)).toMatchObject({
        ownerId: teacher.id,
        instructions: 'No calculators.',
        status: 'draft',
        lastPublishedRevision: null,
      });
    });

    it('needs only a title and a time limit', async () => {
      const { api } = await signedIn();

      const res = await api
        .post('/api/exams')
        .send({ title: 'Quiz', timeLimitSec: 60 })
        .expect(201);

      expect(await stored(res.body.id)).toMatchObject({ course: null, instructions: null });
    });

    it.each([
      ['no title', { title: ' ', timeLimitSec: 900 }],
      ['no time limit', { title: 'Quiz' }],
      ['another owner', { title: 'Quiz', timeLimitSec: 900, ownerId: UNKNOWN_ID }],
    ])('refuses %s', async (_label, body) => {
      const { teacher, api } = await signedIn();

      const res = await api.post('/api/exams').send(body).expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(await db.prisma.exam.count({ where: { ownerId: teacher.id } })).toBe(0);
    });
  });

  describe('GET /', () => {
    it('lists only my exams, last edited first', async () => {
      const { teacher, api } = await signedIn();
      const other = await signedIn();
      await createExam(db.prisma, other.teacher.id);
      const first = await createExam(db.prisma, teacher.id, { title: 'First' });
      const second = await createExam(db.prisma, teacher.id, { title: 'Second' });
      await api.patch(`/api/exams/${first.id}`).send({ course: 'CS 201' }).expect(200);

      const res = await api.get('/api/exams').expect(200);

      expect(examListSchema.parse(res.body)).toEqual(res.body);
      expect(res.body.map(({ id }: { id: string }) => id)).toEqual([first.id, second.id]);
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('is empty for a new teacher', async () => {
      const { api } = await signedIn();

      const res = await api.get('/api/exams').expect(200);

      expect(res.body).toEqual([]);
    });

    it('filters by tab, following the clock', async () => {
      const { teacher, api } = await signedIn();
      await createExam(db.prisma, teacher.id, { title: 'Draft' });
      await published(teacher.id, { state: 'lobby' }, 'Lobby');
      await published(
        teacher.id,
        { mode: 'scheduled', state: 'scheduled', opensAt: fromNow(1), closesAt: fromNow(2) },
        'Later',
      );
      // Still stored as scheduled and running: nothing has touched them since the boundary.
      await published(
        teacher.id,
        { mode: 'scheduled', state: 'scheduled', opensAt: fromNow(-1), closesAt: fromNow(1) },
        'Window open',
      );
      await published(teacher.id, { state: 'running', endsAt: fromNow(-1) }, 'Time is up');

      const titles = async (query: string) => {
        const res = await api.get(`/api/exams${query}`).expect(200);
        return res.body.map(({ title }: { title: string }) => title).sort();
      };

      expect(await titles('?status=draft')).toEqual(['Draft']);
      expect(await titles('?status=scheduled')).toEqual(['Later']);
      expect(await titles('?status=live')).toEqual(['Lobby', 'Window open']);
      expect(await titles('?status=closed')).toEqual(['Time is up']);
      expect(await titles('')).toHaveLength(5);
    });

    it('counts the questions and the students of the session', async () => {
      const { teacher, api } = await signedIn();
      const { exam, session } = await published(teacher.id, { state: 'lobby' });
      await createQuestion(db.prisma, exam.id);
      await createAttempt(db.prisma, session);

      const res = await api.get('/api/exams').expect(200);

      expect(res.body[0]).toMatchObject({
        questionCount: 1,
        session: { id: session.id, mode: 'live', state: 'lobby', joinedCount: 1, attemptCount: 1 },
      });
    });

    it.each(['?status=all', '?owner=me'])('refuses %s', async (query) => {
      const { api } = await signedIn();

      const res = await api.get(`/api/exams${query}`).expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('GET /:id', () => {
    it('returns the exam with its questions in order', async () => {
      const { teacher, api } = await signedIn();
      const exam = await createExam(db.prisma, teacher.id, { instructions: 'Read carefully.' });
      await createQuestion(db.prisma, exam.id, { position: 5, stem: 'Second' });
      await createQuestion(db.prisma, exam.id, { position: 2, stem: 'First' });

      const res = await api.get(`/api/exams/${exam.id}`).expect(200);

      expect(examDetailSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toMatchObject({
        id: exam.id,
        instructions: 'Read carefully.',
        questionCount: 2,
        questions: [{ stem: 'First', correct: null }, { stem: 'Second' }],
      });
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('answers 404 for an unknown id and 400 for a malformed one', async () => {
      const { api } = await signedIn();

      const unknown = await api.get(`/api/exams/${UNKNOWN_ID}`).expect(404);
      expect(unknown.body.error.code).toBe('NOT_FOUND');
      const malformed = await api.get('/api/exams/quiz-3').expect(400);
      expect(malformed.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('PATCH /:id', () => {
    it('changes only what it is sent and bumps the revision', async () => {
      const { teacher, api } = await signedIn();
      const exam = await createExam(db.prisma, teacher.id, {
        course: 'CS 201',
        instructions: 'Read carefully.',
      });

      const res = await api
        .patch(`/api/exams/${exam.id}`)
        .send({ title: 'Quiz 4', course: '' })
        .expect(200);

      expect(examSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toMatchObject({ title: 'Quiz 4', course: null, timeLimitSec: 900 });
      const after = await stored(exam.id);
      expect(after).toMatchObject({
        title: 'Quiz 4',
        course: null,
        instructions: 'Read carefully.',
        draftRevision: exam.draftRevision + 1,
      });
      expect(after.updatedAt.getTime()).toBeGreaterThan(exam.updatedAt.getTime());
    });

    it('leaves the published version alone', async () => {
      const { teacher, api } = await signedIn();
      const { exam, version } = await published(teacher.id, { state: 'lobby' });

      await api.patch(`/api/exams/${exam.id}`).send({ title: 'New title' }).expect(200);

      expect(await db.prisma.examVersion.findUnique({ where: { id: version.id } })).toEqual(
        version,
      );
      expect(await stored(exam.id)).toMatchObject({ draftRevision: 2, lastPublishedRevision: 1 });
    });

    it.each([{}, { title: '' }, { status: 'published' }, { draftRevision: 9 }])(
      'refuses %j',
      async (body) => {
        const { teacher, api } = await signedIn();
        const exam = await createExam(db.prisma, teacher.id);

        await api.patch(`/api/exams/${exam.id}`).send(body).expect(400);

        expect(await stored(exam.id)).toEqual(exam);
      },
    );
  });

  describe('PATCH /:id/delivery', () => {
    const DELIVERY = { ...DEFAULT_DELIVERY, mode: 'scheduled', shuffleOptions: false };

    it('saves the settings and keeps the others', async () => {
      const { teacher, api } = await signedIn();
      const exam = await createExam(db.prisma, teacher.id, {
        defaultSettings: { monitoring: 'strict', shuffleOptions: true },
      });

      await api.patch(`/api/exams/${exam.id}/delivery`).send(DELIVERY).expect(204);

      const after = await stored(exam.id);
      expect(after.defaultSettings).toEqual({ monitoring: 'strict', ...DELIVERY });
      expect(after.updatedAt.getTime()).toBeGreaterThan(exam.updatedAt.getTime());
      const res = await api.get(`/api/exams/${exam.id}`).expect(200);
      expect(res.body.delivery).toEqual(DELIVERY);
    });

    it('does not count as an edit of the questions', async () => {
      const { teacher, api } = await signedIn();
      const exam = await createExam(db.prisma, teacher.id);

      await api.patch(`/api/exams/${exam.id}/delivery`).send(DELIVERY).expect(204);

      expect((await stored(exam.id)).draftRevision).toBe(exam.draftRevision);
    });

    it.each([{}, { mode: 'live' }, { ...DELIVERY, graceSec: 900 }, { ...DELIVERY, mode: 'x' }])(
      'refuses %j',
      async (body) => {
        const { teacher, api } = await signedIn();
        const exam = await createExam(db.prisma, teacher.id);

        const res = await api.patch(`/api/exams/${exam.id}/delivery`).send(body).expect(400);

        expect(res.body.error.code).toBe('VALIDATION_ERROR');
        expect((await stored(exam.id)).defaultSettings).toEqual(exam.defaultSettings);
      },
    );
  });

  describe('DELETE /:id', () => {
    it('deletes a draft', async () => {
      const { teacher, api } = await signedIn();
      const exam = await createExam(db.prisma, teacher.id);
      await createQuestion(db.prisma, exam.id);

      await api.delete(`/api/exams/${exam.id}`).expect(204);

      expect(await db.prisma.exam.count({ where: { id: exam.id } })).toBe(0);
      expect(await db.prisma.question.count({ where: { examId: exam.id } })).toBe(0);
      await api.delete(`/api/exams/${exam.id}`).expect(404);
    });

    it('deletes a closed exam with its versions, sessions and results', async () => {
      const { teacher, exam, version, session, attempt } = await createHistory(db.prisma);
      await db.prisma.user.update({
        where: { id: teacher.id },
        data: { emailVerifiedAt: new Date() },
      });
      await db.prisma.examSession.update({
        where: { id: session.id },
        data: { state: 'ended', endedAt: new Date() },
      });

      await t
        .http()
        .delete(`/api/exams/${exam.id}`)
        .set('Authorization', `Bearer ${tokens.signAccess(teacher)}`)
        .expect(204);

      expect(await db.prisma.exam.count({ where: { id: exam.id } })).toBe(0);
      expect(await db.prisma.examVersion.count({ where: { id: version.id } })).toBe(0);
      expect(await db.prisma.examSession.count({ where: { id: session.id } })).toBe(0);
      expect(await db.prisma.attempt.count({ where: { id: attempt.id } })).toBe(0);
    });

    it.each([
      ['in the lobby', { state: 'lobby' as const }],
      ['running', { state: 'running' as const, endsAt: fromNow(1) }],
      ['paused', { state: 'paused' as const, endsAt: fromNow(-1) }],
      [
        'an open window',
        {
          mode: 'scheduled' as const,
          state: 'scheduled' as const,
          opensAt: fromNow(-1),
          closesAt: fromNow(1),
        },
      ],
    ])('refuses while a session is %s', async (_label, data) => {
      const { teacher, api } = await signedIn();
      const { exam, version } = await published(teacher.id, data);
      await createSession(db.prisma, version, { state: 'ended' });
      const before = await stored(exam.id);

      const res = await api.delete(`/api/exams/${exam.id}`).expect(409);

      expect(res.body.error).toEqual({
        code: 'EXAM_IN_USE',
        message: 'End the running session before deleting this exam.',
      });
      expect(await stored(exam.id)).toEqual(before);
    });

    it('allows it before a scheduled window opens', async () => {
      const { teacher, api } = await signedIn();
      const { exam } = await published(teacher.id, {
        mode: 'scheduled',
        state: 'scheduled',
        opensAt: fromNow(1),
        closesAt: fromNow(2),
      });

      await api.delete(`/api/exams/${exam.id}`).expect(204);
    });
  });

  describe('POST /:id/duplicate', () => {
    it('copies the draft and its questions, not its sessions', async () => {
      const { teacher, api } = await signedIn();
      const { exam } = await published(teacher.id, { state: 'ended' }, 'Quiz 3');
      await db.prisma.exam.update({
        where: { id: exam.id },
        data: {
          course: 'CS 201',
          instructions: 'Read carefully.',
          defaultSettings: { shuffleQuestions: false },
        },
      });
      await createQuestion(db.prisma, exam.id, { position: 4, stem: 'Second' });
      await createQuestion(db.prisma, exam.id, {
        position: 1,
        type: 'fill_blank',
        stem: 'First',
        options: [],
        correct: { accepted: ['log n'] },
        matchRules: { caseSensitive: true, ignoreAccents: false, ignorePunctuation: true },
        points: 3,
        explanation: 'Halves each time.',
        source: 'import',
        importConfidence: 0.9,
      });

      const res = await api.post(`/api/exams/${exam.id}/duplicate`).expect(201);

      expect(examSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toMatchObject({
        title: 'Quiz 3 (copy)',
        course: 'CS 201',
        status: 'draft',
        questionCount: 2,
        session: null,
      });
      expect(res.body.id).not.toBe(exam.id);
      expect(await stored(res.body.id)).toMatchObject({
        ownerId: teacher.id,
        instructions: 'Read carefully.',
        defaultSettings: { shuffleQuestions: false },
        lastPublishedRevision: null,
        currentVersionId: null,
      });
      const original = await api.get(`/api/exams/${exam.id}`).expect(200);
      const copy = await api.get(`/api/exams/${res.body.id}`).expect(200);
      const withoutIds = (questions: { id: string }[]) =>
        questions.map(({ id: _, ...question }) => question);
      expect(withoutIds(copy.body.questions)).toEqual(withoutIds(original.body.questions));
      expect(copy.body.questions[0].id).not.toBe(original.body.questions[0].id);
    });

    it('applies the changes sent with it to the copy only', async () => {
      const { teacher, api } = await signedIn();
      const exam = await createExam(db.prisma, teacher.id, {
        title: 'Quiz 3',
        course: 'CS 201',
        instructions: 'Read carefully.',
      });
      await createQuestion(db.prisma, exam.id);

      const res = await api
        .post(`/api/exams/${exam.id}/duplicate`)
        .send({ title: 'Quiz 4', course: '', timeLimitSec: 1_200 })
        .expect(201);

      expect(res.body).toMatchObject({
        title: 'Quiz 4',
        course: null,
        timeLimitSec: 1_200,
        questionCount: 1,
      });
      expect((await stored(res.body.id)).instructions).toBe('Read carefully.');
      expect(await stored(exam.id)).toEqual(exam);
    });

    it.each([
      ['an empty title', { title: ' ' }],
      ['a time limit out of range', { timeLimitSec: 59 }],
      ['another owner', { ownerId: UNKNOWN_ID }],
    ])('refuses %s and copies nothing', async (_name, body) => {
      const { teacher, api } = await signedIn();
      const exam = await createExam(db.prisma, teacher.id);

      const res = await api.post(`/api/exams/${exam.id}/duplicate`).send(body).expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(await db.prisma.exam.count({ where: { ownerId: teacher.id } })).toBe(1);
    });

    it('keeps the title within its limit', async () => {
      const { teacher, api } = await signedIn();
      const exam = await createExam(db.prisma, teacher.id, { title: 'a'.repeat(150) });

      const res = await api.post(`/api/exams/${exam.id}/duplicate`).expect(201);

      expect(res.body.title).toBe(`${'a'.repeat(143)} (copy)`);
    });
  });
});
