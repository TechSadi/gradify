import {
  DEFAULT_DELIVERY,
  examSnapshotSchema,
  type PublishResult,
  publishResultSchema,
} from '@gradify/shared';
import { createJoinCode } from '../../src/lib/ids';
import { TokensService } from '../../src/modules/auth/tokens';
import { createTestApp, TEST_ORIGIN, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { createExam, createQuestion, createTeacher } from '../support/factories';

// The real codes, unless a test needs a certain one.
jest.mock('../../src/lib/ids', () => {
  const actual = jest.requireActual<{ createJoinCode: () => string }>('../../src/lib/ids');
  return { createJoinCode: jest.fn(() => actual.createJoinCode()) };
});

const HOUR_MS = 3_600_000;
const { mode: _mode, ...SETTINGS } = DEFAULT_DELIVERY;
const LIVE = { mode: 'live', timeLimitSec: 900, settings: SETTINGS };

const fromNow = (hours: number) => new Date(Date.now() + hours * HOUR_MS).toISOString();
const scheduled = (opensIn = 24, closesIn = 26) => ({
  ...LIVE,
  mode: 'scheduled',
  opensAt: fromNow(opensIn),
  closesAt: fromNow(closesIn),
});

describe('POST /api/exams/:id/publish', () => {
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

  /** A teacher with a valid exam of one question, and their client. */
  const setup = async () => {
    const teacher = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });
    const exam = await createExam(db.prisma, teacher.id, { instructions: 'No calculators.' });
    const question = await createQuestion(db.prisma, exam.id, {
      correct: { value: true },
      explanation: 'For the teacher.',
      points: 2,
    });
    const api = t.http().set('Authorization', `Bearer ${tokens.signAccess(teacher)}`);
    const publish = (body: object) => api.post(`/api/exams/${exam.id}/publish`).send(body);
    const published = async (body: object): Promise<PublishResult> =>
      (await publish(body).expect(201)).body;
    const edit = (stem: string) =>
      api
        .patch(`/api/exams/${exam.id}/questions/${question.id}`)
        .send({ type: 'true_false', stem, correct: { value: true }, points: 2 })
        .expect(200);
    return { teacher, exam, question, api, publish, published, edit };
  };
  const storedExam = (id: string) => db.prisma.exam.findUniqueOrThrow({ where: { id } });
  const versionsOf = (examId: string) =>
    db.prisma.examVersion.findMany({ where: { examId }, orderBy: { versionNo: 'asc' } });
  const sessionsOf = (examId: string) =>
    db.prisma.examSession.findMany({ where: { examId }, orderBy: { createdAt: 'asc' } });
  const usageOf = async (userId: string) =>
    (await db.prisma.usageCounter.findFirst({ where: { userId } }))?.examsPublished ?? 0;

  it('publishes a scheduled exam with a code, a link and a QR code', async () => {
    const { teacher, exam, question, publish } = await setup();
    const body = {
      ...scheduled(),
      timeLimitSec: 1800,
      settings: { ...SETTINGS, shuffleOptions: false, monitoring: 'strict' },
    };

    const res = await publish(body).expect(201);

    expect(publishResultSchema.parse(res.body)).toEqual(res.body);
    expect(res.headers['cache-control']).toBe('no-store');
    const { session, joinUrl, qrSvg } = res.body as PublishResult;
    expect(session).toMatchObject({
      examId: exam.id,
      versionNo: 1,
      mode: 'scheduled',
      state: 'scheduled',
      opensAt: body.opensAt,
      closesAt: body.closesAt,
      timeLimitSec: 1800,
      maxStudents: 150,
      settings: {
        ...body.settings,
        autoSubmitAtZero: true,
        oneMinuteSound: true,
        showScoreAfterSubmit: true,
        graceSec: 5,
      },
    });
    expect(session.joinCode).toMatch(/^\d{6}$/);
    expect(joinUrl).toBe(`${TEST_ORIGIN}/j/${session.joinCode}`);
    expect(qrSvg).toMatch(/^<svg [^]*<\/svg>\s*$/);

    const [version] = await versionsOf(exam.id);
    expect(examSnapshotSchema.parse(version?.snapshot)).toEqual({
      title: exam.title,
      instructions: 'No calculators.',
      // The exam's own: the session has the one that was published with.
      timeLimitSec: 900,
      questions: [
        {
          id: question.id,
          type: 'true_false',
          stem: question.stem,
          options: [true, false],
          correct: { value: true },
          matchRules: question.matchRules,
          points: 2,
        },
      ],
    });
    expect(version).toMatchObject({ totalPoints: 2, questionCount: 1, publishedBy: teacher.id });
    expect(await storedExam(exam.id)).toMatchObject({
      status: 'published',
      timeLimitSec: 900,
      draftRevision: exam.draftRevision,
      lastPublishedRevision: exam.draftRevision,
      currentVersionId: version?.id,
      defaultSettings: { mode: 'scheduled', ...body.settings },
    });
    expect(await usageOf(teacher.id)).toBe(1);

    const logs = await db.prisma.auditLog.findMany({
      where: { actorId: teacher.id },
      orderBy: { action: 'asc' },
    });
    expect(logs).toHaveLength(2);
    expect(logs).toMatchObject([
      { action: 'exam.published', actorType: 'teacher', targetType: 'exam', targetId: exam.id },
      { action: 'session.created', targetType: 'session', targetId: session.id },
    ]);
  });

  it('opens the lobby of a live exam', async () => {
    const { exam, api, published } = await setup();

    const { session } = await published(LIVE);

    expect(session).toMatchObject({ mode: 'live', state: 'lobby', opensAt: null, closesAt: null });
    const res = await api.get(`/api/exams/${exam.id}`).expect(200);
    expect(res.body).toMatchObject({
      status: 'live',
      session: { id: session.id, joinCode: session.joinCode },
    });
  });

  it('is open at once when the opening time has passed', async () => {
    const { published } = await setup();
    expect((await published(scheduled(-1, 1))).session.state).toBe('open');
  });

  it('keeps the number of violations only with strict monitoring', async () => {
    const { published } = await setup();
    const settings = { ...SETTINGS, strictAutoSubmitAfter: 3 };

    const standard = await published({ ...LIVE, settings });
    const strict = await published({ ...LIVE, settings: { ...settings, monitoring: 'strict' } });

    expect(standard.session.settings.strictAutoSubmitAfter).toBeNull();
    expect(strict.session.settings.strictAutoSubmitAfter).toBe(3);
  });

  describe('versions', () => {
    it('reuses the version when only the settings changed', async () => {
      const { teacher, exam, api, published } = await setup();

      const first = await published(LIVE);
      await api
        .patch(`/api/exams/${exam.id}/delivery`)
        .send({ ...DEFAULT_DELIVERY, shuffleQuestions: false })
        .expect(204);
      const second = await published({ ...scheduled(), timeLimitSec: 3600 });

      expect(await versionsOf(exam.id)).toHaveLength(1);
      expect(second.session.versionNo).toBe(1);
      expect(second.session.joinCode).not.toBe(first.session.joinCode);
      const sessions = await sessionsOf(exam.id);
      expect(sessions).toHaveLength(2);
      expect(sessions[0]?.versionId).toBe(sessions[1]?.versionId);
      expect(await usageOf(teacher.id)).toBe(1);
    });

    it('creates version 2 after an edit and leaves version 1 and its session unchanged', async () => {
      const { teacher, exam, published, edit } = await setup();
      await published(LIVE);
      const [versionOne] = await versionsOf(exam.id);
      const [sessionOne] = await sessionsOf(exam.id);

      await edit('A heap is a tree.');
      const second = await published(LIVE);

      expect(second.session.versionNo).toBe(2);
      const versions = await versionsOf(exam.id);
      expect(versions).toHaveLength(2);
      expect(versions[0]).toEqual(versionOne);
      expect(versions[1]?.contentHash).not.toBe(versionOne?.contentHash);
      expect(versions[1]?.snapshot).toMatchObject({ questions: [{ stem: 'A heap is a tree.' }] });
      const sessions = await sessionsOf(exam.id);
      expect(sessions[0]).toEqual(sessionOne);
      expect(sessions[1]?.versionId).toBe(versions[1]?.id);
      expect(await storedExam(exam.id)).toMatchObject({
        currentVersionId: versions[1]?.id,
        lastPublishedRevision: exam.draftRevision + 1,
      });
      expect(await usageOf(teacher.id)).toBe(2);
    });

    it('can’t be changed once published', async () => {
      const { exam, published } = await setup();
      await published(LIVE);
      const [version] = await versionsOf(exam.id);

      await expect(
        db.prisma.examVersion.update({ where: { id: version?.id ?? '' }, data: { snapshot: {} } }),
      ).rejects.toThrow('append-only');

      expect(await versionsOf(exam.id)).toEqual([version]);
    });

    it('creates one version when the exam is published in parallel', async () => {
      const { teacher, exam, publish } = await setup();

      const results = await Promise.all([1, 2, 3, 4].map(() => publish(LIVE)));

      expect(results.map(({ status }) => status)).toEqual([201, 201, 201, 201]);
      expect(await versionsOf(exam.id)).toHaveLength(1);
      const codes = (await sessionsOf(exam.id)).map(({ joinCode }) => joinCode);
      expect(new Set(codes).size).toBe(4);
      expect(await usageOf(teacher.id)).toBe(1);
    });
  });

  describe('refusals', () => {
    it('lists what is wrong with the exam and writes nothing', async () => {
      const { teacher, exam, publish } = await setup();
      const second = await createQuestion(db.prisma, exam.id, { position: 2, stem: '' });
      const before = await storedExam(exam.id);

      const res = await publish(LIVE).expect(422);

      expect(res.body.error.code).toBe('EXAM_INVALID');
      expect(res.body.error.details).toEqual({
        issues: [
          { questionId: second.id, code: 'stem_missing', message: 'Add the question text.' },
          { questionId: second.id, code: 'correct_missing', message: 'Choose the correct answer.' },
        ],
      });
      expect(await storedExam(exam.id)).toEqual(before);
      expect(await versionsOf(exam.id)).toEqual([]);
      expect(await sessionsOf(exam.id)).toEqual([]);
      expect(await usageOf(teacher.id)).toBe(0);
      expect(await db.prisma.auditLog.count({ where: { actorId: teacher.id } })).toBe(0);
    });

    it('refuses a window that is already over', async () => {
      const { exam, publish } = await setup();

      const res = await publish(scheduled(-3, -1)).expect(400);

      expect(res.body.error).toMatchObject({
        code: 'VALIDATION_ERROR',
        details: [{ path: 'closesAt', message: 'Choose a closing time that hasn’t passed yet.' }],
      });
      expect(await sessionsOf(exam.id)).toEqual([]);
    });

    it.each([
      ['a live exam with a window', { ...scheduled(), mode: 'live' }],
      ['a scheduled exam without one', { ...LIVE, mode: 'scheduled' }],
      ['a window that closes before it opens', scheduled(26, 24)],
      ['an always-on setting', { ...LIVE, settings: { ...SETTINGS, graceSec: 900 } }],
      ['a capacity', { ...LIVE, maxStudents: 5000 }],
    ])('refuses %s', async (_label, body) => {
      const { exam, publish } = await setup();

      const res = await publish(body).expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(await sessionsOf(exam.id)).toEqual([]);
    });

    it('refuses the 31st publish in an hour, per teacher', async () => {
      const { publish } = await setup();
      const other = await setup();
      for (let i = 0; i < 30; i++) await publish(LIVE).expect(201);

      const res = await publish(LIVE).expect(429);

      expect(res.body.error.code).toBe('RATE_LIMITED');
      await other.publish(LIVE).expect(201);
    });
  });

  describe('join codes', () => {
    const nextCodes = (...codes: string[]) => {
      for (const code of codes) jest.mocked(createJoinCode).mockReturnValueOnce(code);
    };

    it('tries again when an active session has the code', async () => {
      const a = await setup();
      const b = await setup();
      nextCodes('700001');
      await a.published(LIVE);

      nextCodes('700001', '700001', '700002');
      const { session } = await b.published(LIVE);

      expect(session.joinCode).toBe('700002');
    });

    it('gives out the code of an ended session again', async () => {
      const a = await setup();
      const b = await setup();
      nextCodes('700003');
      const { session } = await a.published(LIVE);
      await db.prisma.examSession.update({ where: { id: session.id }, data: { state: 'ended' } });

      nextCodes('700003');

      expect((await b.published(LIVE)).session.joinCode).toBe('700003');
    });

    it('gives up after 10 tries and writes nothing', async () => {
      const a = await setup();
      const b = await setup();
      nextCodes('700004');
      await a.published(LIVE);

      nextCodes(...Array<string>(10).fill('700004'));
      await b.publish(LIVE).expect(500);

      expect(await versionsOf(b.exam.id)).toEqual([]);
      expect(await storedExam(b.exam.id)).toMatchObject({ status: 'draft' });
    });
  });
});
