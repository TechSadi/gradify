import { DEFAULT_MATCH_RULES, PLANS, questionSchema } from '@gradify/shared';
import { TokensService } from '../../src/modules/auth/tokens';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { createExam, createQuestion, createTeacher } from '../support/factories';

const MAX_QUESTIONS = PLANS.free.questionsPerExam;
const UNKNOWN_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b';

const common = { matchRules: { ...DEFAULT_MATCH_RULES }, points: 2, explanation: null };
const mcq = {
  ...common,
  type: 'mcq' as const,
  stem: 'Which is last in, first out?',
  options: [
    { id: 'o1', text: 'Queue' },
    { id: 'o2', text: 'Stack' },
  ],
  correct: { optionId: 'o2' },
};
const trueFalse = {
  ...common,
  type: 'true_false' as const,
  stem: 'A tree has no cycles.',
  options: [true, false],
  correct: { value: true },
};
const blank = {
  ...common,
  type: 'fill_blank' as const,
  stem: 'Binary search is O(_____).',
  options: [],
  correct: { accepted: ['log n', 'logn'] },
  matchRules: { caseSensitive: true, ignoreAccents: false, ignorePunctuation: true },
  explanation: 'It halves the range each time.',
};

describe('/api/exams/:id/questions', () => {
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

  const list = (examId: string) =>
    db.prisma.question.findMany({ where: { examId }, orderBy: { position: 'asc' } });
  const stems = async (examId: string) => (await list(examId)).map(({ stem }) => stem);
  const revision = async (id: string) =>
    (await db.prisma.exam.findUniqueOrThrow({ where: { id } })).draftRevision;

  /** An exam with `count` questions, "Q1" first, and a client signed in as its teacher. */
  const setUp = async (count = 0) => {
    const teacher = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });
    const exam = await createExam(db.prisma, teacher.id);
    await db.prisma.question.createMany({
      data: Array.from({ length: count }, (_, index) => ({
        examId: exam.id,
        position: index + 1,
        type: 'true_false' as const,
        stem: `Q${index + 1}`,
        options: [true, false],
      })),
    });
    const ids = (await list(exam.id)).map(({ id }) => id);
    const api = t.http().set('Authorization', `Bearer ${tokens.signAccess(teacher)}`);
    return { exam, ids, api, url: `/api/exams/${exam.id}/questions` };
  };

  describe('POST /', () => {
    it.each([mcq, trueFalse, blank])('adds a $type question at the end', async (question) => {
      const { exam, api, url } = await setUp(2);

      const res = await api.post(url).send(question).expect(201);

      expect(questionSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual({ ...question, id: expect.any(String), source: 'manual' });
      expect(res.headers['cache-control']).toBe('no-store');
      expect(await stems(exam.id)).toEqual(['Q1', 'Q2', question.stem]);
      expect(await revision(exam.id)).toBe(1);
    });

    it('saves an unfinished question and fills in the defaults', async () => {
      const { api, url } = await setUp();

      const res = await api
        .post(url)
        .send({ type: 'mcq', stem: '', options: [], correct: null, points: 1 })
        .expect(201);

      expect(res.body).toMatchObject({
        stem: '',
        correct: null,
        matchRules: DEFAULT_MATCH_RULES,
        explanation: null,
      });
    });

    it.each([
      ['an unknown type', { ...mcq, type: 'essay' }],
      ['0 points', { ...mcq, points: 0 }],
      ['a source', { ...mcq, source: 'import' }],
      ['another exam', { ...mcq, examId: UNKNOWN_ID }],
      // Postgres can't store it, and pasted text may hold it.
      ['a NUL character in the text', { ...mcq, stem: 'a\0b' }],
      ['a NUL character in an option id', { ...mcq, options: [{ id: 'o\0', text: 'x' }] }],
    ])('refuses %s', async (_label, body) => {
      const { exam, api, url } = await setUp();

      const res = await api.post(url).send(body).expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(await stems(exam.id)).toEqual([]);
      expect(await revision(exam.id)).toBe(0);
    });

    it('stops at 200 questions', async () => {
      const { exam, api, url } = await setUp(MAX_QUESTIONS);

      const res = await api.post(url).send(mcq).expect(403);

      expect(res.body.error).toEqual({
        code: 'LIMIT_REACHED',
        message: 'An exam can have up to 200 questions.',
        details: { limit: 'questionsPerExam' },
      });
      expect(await list(exam.id)).toHaveLength(MAX_QUESTIONS);
      expect(await revision(exam.id)).toBe(0);
    });

    it('holds the cap and the order when questions are added at the same time', async () => {
      const { exam, api, url } = await setUp(MAX_QUESTIONS - 2);

      const results = await Promise.all(Array.from({ length: 5 }, () => api.post(url).send(mcq)));

      expect(results.map(({ status }) => status).sort()).toEqual([201, 201, 403, 403, 403]);
      const positions = (await list(exam.id)).map(({ position }) => position);
      expect(positions).toHaveLength(MAX_QUESTIONS);
      expect(new Set(positions).size).toBe(MAX_QUESTIONS);
      expect(await revision(exam.id)).toBe(2);
    });
  });

  describe('PATCH /:questionId', () => {
    it('replaces the question, keeping its id, place and source', async () => {
      const { exam, api, url } = await setUp(1);
      const imported = await createQuestion(db.prisma, exam.id, { position: 2, source: 'import' });
      await createQuestion(db.prisma, exam.id, { position: 3, stem: 'Last' });

      const res = await api.patch(`${url}/${imported.id}`).send(blank).expect(200);

      expect(res.body).toEqual({ ...blank, id: imported.id, source: 'import' });
      expect(res.headers['cache-control']).toBe('no-store');
      expect(await stems(exam.id)).toEqual(['Q1', blank.stem, 'Last']);
      expect(await revision(exam.id)).toBe(1);
    });

    it('can clear the answer again', async () => {
      const { exam, api, url } = await setUp();
      const created = await api.post(url).send(mcq).expect(201);

      await api
        .patch(`${url}/${created.body.id}`)
        .send({ ...mcq, correct: null })
        .expect(200);

      expect((await list(exam.id))[0]?.correct).toBeNull();
    });

    it('refuses an answer that does not fit the type', async () => {
      const { exam, ids, api, url } = await setUp(1);
      const before = await list(exam.id);

      await api
        .patch(`${url}/${ids[0]}`)
        .send({ ...mcq, correct: { value: true } })
        .expect(400);

      expect(await list(exam.id)).toEqual(before);
    });

    it('answers 404 for an unknown question and keeps the revision', async () => {
      const { exam, api, url } = await setUp(1);

      const res = await api.patch(`${url}/${UNKNOWN_ID}`).send(mcq).expect(404);

      expect(res.body.error.code).toBe('NOT_FOUND');
      expect(await revision(exam.id)).toBe(0);
    });

    it('answers 400 for a malformed question id', async () => {
      const { api, url } = await setUp();

      await api.patch(`${url}/o1`).send(mcq).expect(400);
    });
  });

  describe('DELETE /:questionId', () => {
    it('removes the question; the next new one still goes to the end', async () => {
      const { exam, ids, api, url } = await setUp(3);

      await api.delete(`${url}/${ids[1]}`).expect(204);

      expect(await stems(exam.id)).toEqual(['Q1', 'Q3']);
      expect(await revision(exam.id)).toBe(1);
      await api.delete(`${url}/${ids[1]}`).expect(404);
      expect(await revision(exam.id)).toBe(1);
      await api.post(url).send(mcq).expect(201);
      expect(await stems(exam.id)).toEqual(['Q1', 'Q3', mcq.stem]);
    });
  });

  describe('PATCH /order', () => {
    it('saves the new order', async () => {
      const { exam, ids, api, url } = await setUp(4);

      await api.patch(`${url}/order`).send({ questionIds: ids.toReversed() }).expect(204);

      expect(await stems(exam.id)).toEqual(['Q4', 'Q3', 'Q2', 'Q1']);
      expect(await revision(exam.id)).toBe(1);
    });

    it.each([
      ['a missing question', (ids: string[]) => ids.slice(1)],
      ['an unknown question', (ids: string[]) => [...ids.slice(1), UNKNOWN_ID]],
      ['one question too many', (ids: string[]) => [...ids, UNKNOWN_ID]],
    ])('refuses %s', async (_label, change) => {
      const { exam, ids, api, url } = await setUp(3);

      const res = await api
        .patch(`${url}/order`)
        .send({ questionIds: change(ids) })
        .expect(400);

      expect(res.body.error).toEqual({
        code: 'VALIDATION_ERROR',
        message: 'The questions have changed. Refresh and try again.',
      });
      expect(await stems(exam.id)).toEqual(['Q1', 'Q2', 'Q3']);
      expect(await revision(exam.id)).toBe(0);
    });

    it('refuses the same question twice', async () => {
      const { ids, api, url } = await setUp(2);

      await api
        .patch(`${url}/order`)
        .send({ questionIds: [ids[0], ids[0]] })
        .expect(400);
    });
  });

  describe('POST /:questionId/duplicate', () => {
    it('puts a copy right after the original', async () => {
      const { exam, api, url } = await setUp(1);
      const original = await createQuestion(db.prisma, exam.id, {
        ...blank,
        position: 2,
        source: 'import',
      });
      await createQuestion(db.prisma, exam.id, { position: 3, stem: 'Q3' });
      await createQuestion(db.prisma, exam.id, { position: 4, stem: 'Q4' });

      const res = await api.post(`${url}/${original.id}/duplicate`).expect(201);

      expect(questionSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual({ ...blank, id: expect.any(String), source: 'import' });
      const after = await list(exam.id);
      expect(after.map(({ stem }) => stem)).toEqual(['Q1', blank.stem, blank.stem, 'Q3', 'Q4']);
      expect(after[1]?.id).toBe(original.id);
      expect(after[2]?.id).toBe(res.body.id);
      expect(await revision(exam.id)).toBe(1);
    });

    it('copies a question without an answer', async () => {
      const { exam, ids, api, url } = await setUp(1);

      await api.post(`${url}/${ids[0]}/duplicate`).expect(201);

      expect((await list(exam.id)).map(({ correct }) => correct)).toEqual([null, null]);
    });

    it('stops at 200 questions', async () => {
      const { exam, ids, api, url } = await setUp(MAX_QUESTIONS);

      const res = await api.post(`${url}/${ids[0]}/duplicate`).expect(403);

      expect(res.body.error.code).toBe('LIMIT_REACHED');
      expect(await revision(exam.id)).toBe(0);
    });
  });
});
