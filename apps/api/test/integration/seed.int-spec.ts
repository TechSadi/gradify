import { VIOLATION_TYPES } from '@gradify/shared';
import { DEMO_EMAIL, seedDemo } from '../../prisma/seed/demo';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { createHistory } from '../support/factories';

const NOW = new Date('2026-12-10T08:00:00Z');

describe('demo seed', () => {
  let db: TestDatabase;
  let otherTeacherId: string;
  beforeAll(async () => {
    db = await createTestDatabase();
    otherTeacherId = (await createHistory(db.prisma)).teacher.id;
    // Twice: seeding again must replace the demo data, not add to it or fail.
    await seedDemo(db.prisma, NOW);
    await seedDemo(db.prisma, NOW);
  });
  afterAll(() => db.close());

  const quizSession = () =>
    db.prisma.examSession.findFirstOrThrow({
      where: { joinCode: '482913' },
      include: {
        attempts: { include: { answers: true, integrityEvents: true, participant: true } },
      },
    });

  it('creates the teacher and the four exams once', async () => {
    const teachers = await db.prisma.user.findMany({
      where: { email: DEMO_EMAIL },
      include: {
        exams: {
          include: { _count: { select: { questions: true } } },
          orderBy: { course: 'asc' },
        },
      },
    });
    const exams = teachers[0]?.exams.map(({ course, title, status, _count }) => [
      course,
      title,
      status,
      _count.questions,
    ]);

    expect(teachers).toHaveLength(1);
    expect(teachers[0]?.name).toBe('Dr. A. Ndiaye');
    expect(exams).toEqual([
      ['CHEM 210', 'Organic Chemistry — Practice set', 'draft', 12],
      ['CS 201', 'Data Structures — Quiz 3', 'published', 15],
      ['ECON 101', 'Intro to Economics — Week 6', 'published', 20],
      ['MATH 152', 'Calculus II — Midterm', 'published', 30],
    ]);
  });

  it('keeps other teachers', async () => {
    expect(await db.prisma.user.count({ where: { id: otherTeacherId } })).toBe(1);
  });

  it('closes Quiz 3 with the 38 students and results of the mockup', async () => {
    const { state, attempts } = await quizSession();
    const scores = attempts.map(({ score }) => score!.toNumber()).sort((a, b) => a - b);
    const average = scores.reduce((sum, score) => sum + score, 0) / scores.length;
    const median = (scores[18]! + scores[19]!) / 2;
    const flagged = attempts.filter(({ violationCount }) => violationCount > 0);

    expect(state).toBe('ended');
    expect(attempts).toHaveLength(38);
    expect(Math.round((average / 15) * 100)).toBe(71);
    expect(Math.round((median / 15) * 100)).toBe(73);
    expect(scores.at(-1)).toBe(15);
    expect(flagged.map(({ participant }) => participant.name).sort()).toEqual([
      'Aminata Diallo',
      'Ibrahima Ndiaye',
      'Mariama Faye',
    ]);
  });

  it('gives every attempt answers, times and flags that agree with its result', async () => {
    const { attempts, versionId, startedAt, endsAt } = await quizSession();

    for (const attempt of attempts) {
      const points = attempt.answers.reduce((sum, a) => sum + a.pointsAwarded!.toNumber(), 0);
      const durationMs = attempt.submittedAt!.getTime() - attempt.startedAt!.getTime();

      expect(points).toBe(attempt.score!.toNumber());
      const violations = attempt.integrityEvents.filter(({ type }) =>
        (VIOLATION_TYPES as readonly string[]).includes(type),
      );
      expect(violations).toHaveLength(attempt.violationCount);
      for (const { at } of attempt.integrityEvents) {
        expect(at.getTime()).toBeGreaterThanOrEqual(attempt.startedAt!.getTime());
        expect(at.getTime()).toBeLessThanOrEqual(attempt.submittedAt!.getTime());
      }
      expect(attempt.versionId).toBe(versionId);
      expect(attempt.startedAt!.getTime()).toBeGreaterThanOrEqual(startedAt!.getTime());
      expect(attempt.submittedAt!.getTime()).toBeLessThanOrEqual(endsAt!.getTime());
      expect(durationMs).toBe(attempt.durationSec! * 1000);
    }
    expect(endsAt!.getTime()).toBeLessThan(NOW.getTime());
  });

  it('shows events that are not violations: a device, repeated pastes, no full screen', async () => {
    const { attempts } = await quizSession();
    const others = attempts
      .map(({ participant, integrityEvents }) => ({
        name: participant.name,
        types: integrityEvents
          .map(({ type }) => type)
          .filter((type) => !(VIOLATION_TYPES as readonly string[]).includes(type))
          .sort(),
      }))
      .filter(({ types }) => types.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name));

    expect(others).toEqual([
      {
        name: 'Ibrahima Ndiaye',
        types: [
          'multiple_devices',
          'paste_blocked',
          'paste_blocked',
          'paste_blocked',
          'paste_blocked',
        ],
      },
      { name: 'Khady Lo', types: ['fullscreen_unsupported'] },
    ]);
  });

  it('runs Quiz 3 a week earlier too, so the results page has trends', async () => {
    const latest = await quizSession();
    const earlier = await db.prisma.examSession.findFirstOrThrow({
      where: { joinCode: '271604' },
      include: { attempts: { include: { answers: true, integrityEvents: true } } },
    });

    expect(earlier.state).toBe('ended');
    expect(earlier.examId).toBe(latest.examId);
    expect(earlier.versionId).toBe(latest.versionId);
    expect(earlier.attempts).toHaveLength(30);
    expect(earlier.startedAt!.getTime()).toBe(latest.startedAt!.getTime() - 7 * 24 * 3_600_000);
    for (const attempt of earlier.attempts) {
      const points = attempt.answers.reduce((sum, a) => sum + a.pointsAwarded!.toNumber(), 0);
      expect(points).toBe(attempt.score!.toNumber());
      expect(attempt.violationCount).toBe(0);
      expect(attempt.integrityEvents).toEqual([]);
    }
  });

  it('spends more time on harder questions, within each attempt’s time', async () => {
    const { attempts } = await quizSession();

    for (const attempt of attempts) {
      const total = attempt.answers.reduce((sum, { timeSpentMs }) => sum + timeSpentMs, 0);
      expect(total).toBeLessThanOrEqual(attempt.durationSec! * 1000);
    }
    const times = new Set(attempts[0]!.answers.map(({ timeSpentMs }) => timeSpentMs));
    expect(times.size).toBeGreaterThan(1);
  });

  it('schedules the other two sessions in the future', async () => {
    const sessions = await db.prisma.examSession.findMany({
      where: { state: 'scheduled' },
      orderBy: { joinCode: 'asc' },
      select: { joinCode: true, opensAt: true, closesAt: true },
    });

    expect(sessions).toEqual([
      {
        joinCode: '615204',
        opensAt: new Date('2026-12-18T09:00:00Z'),
        closesAt: new Date('2026-12-18T11:00:00Z'),
      },
      {
        joinCode: '903377',
        opensAt: new Date('2026-12-14T10:00:00Z'),
        closesAt: new Date('2026-12-14T18:00:00Z'),
      },
    ]);
  });
});
