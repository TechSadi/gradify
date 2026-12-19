import { type DashboardStatsDTO, dashboardStatsSchema } from '@gradify/shared';
import { TokensService } from '../../src/modules/auth/tokens';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import {
  createAttempt,
  createExam,
  createSession,
  createTeacher,
  createVersion,
} from '../support/factories';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const ago = (ms: number) => new Date(Date.now() - ms);

const EMPTY: DashboardStatsDTO = {
  publishedExams: 0,
  publishedThisWeek: 0,
  activeStudents: 0,
  liveSessions: 0,
  attemptsThisMonth: 0,
  averageScore: null,
  averageScoreChange: null,
};

describe('GET /api/dashboard/stats', () => {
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

  const signedIn = async () => {
    const teacher = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });
    const stats = async () => {
      const res = await t
        .http()
        .get('/api/dashboard/stats')
        .set('Authorization', `Bearer ${tokens.signAccess(teacher)}`)
        .expect(200);
      expect(res.headers['cache-control']).toBe('no-store');
      return dashboardStatsSchema.parse(res.body);
    };
    return { teacher, stats };
  };
  const publish = async (ownerId: string, publishedAt = new Date()) => {
    const exam = await createExam(db.prisma, ownerId, { status: 'published' });
    return createVersion(db.prisma, exam, { publishedAt });
  };
  const submitted = (submittedAt: Date, score: number) =>
    ({ status: 'submitted', submittedAt, score, maxScore: 20 }) as const;

  it('is empty for a new teacher, whatever others have', async () => {
    const other = await signedIn();
    const version = await publish(other.teacher.id);
    const session = await createSession(db.prisma, version, { state: 'running' });
    await createAttempt(db.prisma, session, submitted(ago(HOUR_MS), 10));
    const { stats } = await signedIn();

    expect(await stats()).toEqual(EMPTY);
  });

  it('counts published exams, and those first published in the last 7 days', async () => {
    const { teacher, stats } = await signedIn();
    await createExam(db.prisma, teacher.id);
    await publish(teacher.id, ago(6 * DAY_MS));
    const old = await publish(teacher.id, ago(8 * DAY_MS));
    // Published again today: still an old exam.
    await createVersion(db.prisma, { id: old.examId, ownerId: teacher.id }, { versionNo: 2 });

    expect(await stats()).toMatchObject({ publishedExams: 2, publishedThisWeek: 1 });
  });

  it('counts students in sessions that are live now', async () => {
    const { teacher, stats } = await signedIn();
    const version = await publish(teacher.id);
    const running = await createSession(db.prisma, version, { state: 'running' });
    await createAttempt(db.prisma, running);
    await createAttempt(db.prisma, running);
    // Stored as scheduled, but its window is open.
    const open = await createSession(db.prisma, version, {
      mode: 'scheduled',
      state: 'scheduled',
      opensAt: ago(HOUR_MS),
      closesAt: ago(-HOUR_MS),
    });
    await createAttempt(db.prisma, open);
    // Stored as running, but its time is up.
    const over = await createSession(db.prisma, version, { state: 'running', endsAt: ago(1000) });
    await createAttempt(db.prisma, over);
    await createSession(db.prisma, version, {
      mode: 'scheduled',
      state: 'scheduled',
      opensAt: ago(-HOUR_MS),
      closesAt: ago(-2 * HOUR_MS),
    });

    expect(await stats()).toMatchObject({ liveSessions: 2, activeStudents: 3 });
  });

  it('reads this month’s attempts from the usage counter', async () => {
    const { teacher, stats } = await signedIn();
    const period = new Date().toISOString().slice(0, 7);
    await db.prisma.usageCounter.createMany({
      data: [
        { userId: teacher.id, period, attempts: 412 },
        { userId: teacher.id, period: '2020-01', attempts: 99 },
      ],
    });

    expect((await stats()).attemptsThisMonth).toBe(412);
  });

  it('averages the last 30 days and compares with the 30 before', async () => {
    const { teacher, stats } = await signedIn();
    const session = await createSession(db.prisma, await publish(teacher.id), { state: 'ended' });
    const add = (daysAgo: number, score: number) =>
      createAttempt(db.prisma, session, submitted(ago(daysAgo * DAY_MS), score));
    await add(1, 14);
    await add(29.9, 15);

    // 70% and 75%; nothing to compare with yet.
    expect(await stats()).toMatchObject({ averageScore: 73, averageScoreChange: null });

    await add(30.1, 16);
    await add(59.9, 18);
    await add(60.1, 0);
    await createAttempt(db.prisma, session);

    expect(await stats()).toMatchObject({ averageScore: 73, averageScoreChange: -12 });
  });
});
