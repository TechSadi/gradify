import { createTestDatabase, type TestDatabase } from '../support/database';
import {
  createAttempt,
  createExam,
  createHistory,
  createSession,
  createTeacher,
} from '../support/factories';
import { runPrisma } from '../support/prismaCli';

const UNIQUE_VIOLATION = { code: 'P2002' };

describe('schema', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(() => db.close());

  it('matches the migrations', async () => {
    // Exits with 2, so rejects, when schema.prisma has a change no migration makes.
    await runPrisma(
      [
        'migrate',
        'diff',
        '--from-config-datasource',
        '--to-schema',
        'prisma/schema.prisma',
        '--exit-code',
      ],
      db.url,
    );
  });

  it('gives rows time-ordered UUIDv7 ids', async () => {
    const { id } = await createTeacher(db.prisma);
    expect(id[14]).toBe('7');
  });

  it('stores every time with its time zone', async () => {
    const rows = await db.prisma.$queryRaw`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name <> '_prisma_migrations'
        AND data_type = 'timestamp without time zone'`;
    expect(rows).toEqual([]);
  });

  describe('teachers', () => {
    it('treats emails as equal whatever their case', async () => {
      await createTeacher(db.prisma, { email: 'Case@Example.com' });

      await expect(createTeacher(db.prisma, { email: 'case@example.com' })).rejects.toMatchObject(
        UNIQUE_VIOLATION,
      );
      expect(
        await db.prisma.user.findUnique({ where: { email: 'CASE@example.com' } }),
      ).not.toBeNull();
    });

    it('leaves the password hash out unless asked', async () => {
      const { id } = await createTeacher(db.prisma, { passwordHash: 'hash' });

      expect(await db.prisma.user.findUnique({ where: { id } })).not.toHaveProperty('passwordHash');
      expect(
        await db.prisma.user.findUnique({ where: { id }, omit: { passwordHash: false } }),
      ).toHaveProperty('passwordHash', 'hash');
    });
  });

  describe('questions', () => {
    const question = (examId: string, position: number, points = 1) => ({
      examId,
      position,
      points,
      type: 'true_false' as const,
      stem: `Question ${position}`,
    });

    it('can swap places in one transaction, but never share one', async () => {
      const teacher = await createTeacher(db.prisma);
      const exam = await createExam(db.prisma, teacher.id);
      const first = await db.prisma.question.create({ data: question(exam.id, 1) });
      const second = await db.prisma.question.create({ data: question(exam.id, 2) });

      await db.prisma.transaction(async (tx) => {
        await tx.$executeRaw`SET CONSTRAINTS questions_exam_id_position_key DEFERRED`;
        await tx.question.update({ where: { id: first.id }, data: { position: 2 } });
        await tx.question.update({ where: { id: second.id }, data: { position: 1 } });
      });

      const ordered = await db.prisma.question.findMany({
        where: { examId: exam.id },
        orderBy: { position: 'asc' },
      });
      expect(ordered.map(({ id }) => id)).toEqual([second.id, first.id]);
      await expect(db.prisma.question.create({ data: question(exam.id, 1) })).rejects.toMatchObject(
        UNIQUE_VIOLATION,
      );
    });

    it.each([0, 101])('refuses %i points', async (points) => {
      const teacher = await createTeacher(db.prisma);
      const exam = await createExam(db.prisma, teacher.id);

      await expect(
        db.prisma.question.create({ data: question(exam.id, 1, points) }),
      ).rejects.toThrow('questions_points_check');
    });
  });

  describe('sessions', () => {
    it('lets a join code be used again only after its session ended', async () => {
      const { version, session } = await createHistory(db.prisma);
      const { joinCode } = session;

      await expect(createSession(db.prisma, version, { joinCode })).rejects.toMatchObject(
        UNIQUE_VIOLATION,
      );
      await db.prisma.examSession.update({ where: { id: session.id }, data: { state: 'ended' } });
      await expect(createSession(db.prisma, version, { joinCode })).resolves.toBeDefined();
    });

    it.each([
      ['time_limit_sec', { timeLimitSec: 59 }],
      ['time_limit_sec', { timeLimitSec: 28_801 }],
      ['max_students', { maxStudents: 1_001 }],
      ['join_code', { joinCode: '12345' }],
    ])('checks %s: %j', async (column, data) => {
      const { version } = await createHistory(db.prisma);
      await expect(createSession(db.prisma, version, data)).rejects.toThrow(
        `exam_sessions_${column}_check`,
      );
    });

    it.each([59, 28_801])('refuses an exam of %i seconds', async (timeLimitSec) => {
      const teacher = await createTeacher(db.prisma);
      await expect(createExam(db.prisma, teacher.id, { timeLimitSec })).rejects.toThrow(
        'exams_time_limit_sec_check',
      );
    });
  });

  describe('attempts', () => {
    it('allows one attempt per participant', async () => {
      const { attempt, session } = await createHistory(db.prisma);
      await expect(
        createAttempt(db.prisma, session, { participantId: attempt.participantId }),
      ).rejects.toMatchObject(UNIQUE_VIOLATION);
    });

    it('allows a submit key once', async () => {
      const { session } = await createHistory(db.prisma);
      const submitKey = '0197a000-0000-7000-8000-000000000003';
      await createAttempt(db.prisma, session, { submitKey });

      await expect(createAttempt(db.prisma, session, { submitKey })).rejects.toMatchObject(
        UNIQUE_VIOLATION,
      );
    });

    it('allows one answer per question', async () => {
      const { attempt } = await createHistory(db.prisma);
      const answer = await db.prisma.answer.findFirstOrThrow({ where: { attemptId: attempt.id } });

      await expect(
        db.prisma.answer.create({
          data: { ...answer, response: { value: false }, clientSeq: 2 },
        }),
      ).rejects.toMatchObject(UNIQUE_VIOLATION);
    });

    it('holds the score of the largest exam allowed: 200 questions of 100 points', async () => {
      const { session } = await createHistory(db.prisma);
      const attempt = await createAttempt(db.prisma, session, { score: 20_000, maxScore: 20_000 });
      expect(attempt.score?.toNumber()).toBe(20_000);
    });
  });
});
