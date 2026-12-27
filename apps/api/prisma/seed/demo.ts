import { createHash, randomUUID } from 'node:crypto';
import { MAX_STUDENTS_PER_SESSION, type SessionSettings } from '@gradify/shared';
import type { ExamSession, ExamVersion, Prisma, Question } from '../../src/generated/prisma/client';
import { createVersionData } from '../../src/modules/exams/examVersion';
import { toQuestionDTO } from '../../src/modules/questions/questions.serializer';
import type { PrismaService, Tx } from '../../src/prisma/prisma.service';
import {
  CALCULUS,
  CHEMISTRY,
  DATA_STRUCTURES,
  type DemoQuestion,
  type DemoResultQuestion,
  ECONOMICS,
} from './questions';
import { createRandom, pickWeighted, shuffle } from './random';
import { type DemoStudent, SESSION_START_SEC, STUDENTS } from './students';

// The mockup uses a real university's domain. Mail to this one can never reach anybody.
export const DEMO_EMAIL = 'a.ndiaye@example.com';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const MB = 1024 * 1024;
const SEED_TIMEOUT_MS = 60_000;
const MONDAY = 1;
const FRIDAY = 5;

const SETTINGS: SessionSettings = {
  shuffleQuestions: true,
  shuffleOptions: true,
  autoSubmitAtZero: true,
  oneMinuteSound: true,
  monitoring: 'standard',
  strictAutoSubmitAfter: null,
  showScoreAfterSubmit: true,
  allowLateJoin: true,
  graceSec: 5,
};

/**
 * Replaces the demo teacher and everything they own. Times are relative to `now`, so the closed
 * session is always in the past and the scheduled ones in the future.
 */
export async function seedDemo(prisma: PrismaService, now = new Date()): Promise<void> {
  await prisma.purge(
    async (tx) => {
      await tx.user.deleteMany({ where: { email: DEMO_EMAIL } });
      const ownerId = await createTeacher(tx, now);
      await createClosedQuiz(tx, ownerId, now);
      await createScheduledExam(tx, ownerId, now, {
        title: 'Calculus II — Midterm',
        course: 'MATH 152',
        minutes: 90,
        questions: CALCULUS,
        joinCode: '615204',
        opensAt: nextWeekday(now, FRIDAY, 9),
        windowHours: 2,
      });
      await createScheduledExam(tx, ownerId, now, {
        title: 'Intro to Economics — Week 6',
        course: 'ECON 101',
        minutes: 30,
        questions: ECONOMICS,
        joinCode: '903377',
        opensAt: nextWeekday(now, MONDAY, 10),
        windowHours: 8,
      });
      await createExam(tx, ownerId, {
        title: 'Organic Chemistry — Practice set',
        course: 'CHEM 210',
        minutes: 20,
        questions: CHEMISTRY,
        editedAt: new Date(now.getTime() - 2 * HOUR_MS),
      });
    },
    { timeoutMs: SEED_TIMEOUT_MS },
  );
}

async function createTeacher(tx: Tx, now: Date): Promise<string> {
  const { id } = await tx.user.create({
    data: {
      email: DEMO_EMAIL,
      emailVerifiedAt: now,
      name: 'Dr. A. Ndiaye',
      displayTitle: 'Lecturer',
      usageCounters: {
        create: {
          period: now.toISOString().slice(0, 7),
          examsPublished: 8,
          attempts: 412,
          ocrPages: 12,
          storageBytes: 46 * MB,
        },
      },
    },
  });
  return id;
}

interface DemoExam {
  title: string;
  course: string;
  minutes: number;
  questions: DemoQuestion[];
  editedAt: Date;
}

async function createExam(tx: Tx, ownerId: string, demo: DemoExam) {
  const exam = await tx.exam.create({
    data: {
      ownerId,
      title: demo.title,
      course: demo.course,
      instructions: 'Answer every question. Your answers save automatically.',
      timeLimitSec: demo.minutes * 60,
      draftRevision: 1,
      defaultSettings: { ...SETTINGS },
      createdAt: demo.editedAt,
      updatedAt: demo.editedAt,
    },
  });
  const questions = await tx.question.createManyAndReturn({
    data: demo.questions.map(({ type, stem, options, correct, imported }, index) => ({
      examId: exam.id,
      position: index + 1,
      type,
      stem,
      options,
      // Left out when there is no answer yet, so the column is null.
      ...(correct && { correct }),
      ...(imported && { source: 'import' as const, importConfidence: correct ? 0.95 : 0.6 }),
    })),
  });
  questions.sort((a, b) => a.position - b.position);
  return { exam, questions };
}

async function createPublishedExam(tx: Tx, ownerId: string, demo: DemoExam) {
  const { exam, questions } = await createExam(tx, ownerId, demo);
  const version = await tx.examVersion.create({
    data: {
      examId: exam.id,
      versionNo: 1,
      ...createVersionData({ ...exam, questions: questions.map(toQuestionDTO) }),
      publishedAt: demo.editedAt,
      publishedBy: ownerId,
    },
  });
  await tx.exam.update({
    where: { id: exam.id },
    data: {
      status: 'published',
      lastPublishedRevision: exam.draftRevision,
      currentVersionId: version.id,
      updatedAt: demo.editedAt,
    },
  });
  return { version, questions };
}

interface DemoScheduledExam extends Omit<DemoExam, 'editedAt'> {
  joinCode: string;
  opensAt: Date;
  windowHours: number;
}

async function createScheduledExam(
  tx: Tx,
  ownerId: string,
  now: Date,
  demo: DemoScheduledExam,
): Promise<void> {
  const editedAt = new Date(now.getTime() - DAY_MS);
  const { version } = await createPublishedExam(tx, ownerId, { ...demo, editedAt });
  await tx.examSession.create({
    data: {
      examId: version.examId,
      versionId: version.id,
      ownerId,
      mode: 'scheduled',
      state: 'scheduled',
      joinCode: demo.joinCode,
      opensAt: demo.opensAt,
      closesAt: new Date(demo.opensAt.getTime() + demo.windowHours * HOUR_MS),
      timeLimitSec: demo.minutes * 60,
      settings: { ...SETTINGS },
      maxStudents: MAX_STUDENTS_PER_SESSION,
      createdAt: editedAt,
    },
  });
}

/**
 * Quiz 3: yesterday's live session at 14:00 UTC, ended, with everybody's results, and an earlier
 * run of the same exam a week before it, so the results page has trends to compare.
 */
async function createClosedQuiz(tx: Tx, ownerId: string, now: Date): Promise<void> {
  const minutes = 15;
  const yesterday = new Date(now.getTime() - DAY_MS).setUTCHours(14, 0, 0, 0);
  const weekBefore = yesterday - 7 * DAY_MS;

  const { version, questions } = await createPublishedExam(tx, ownerId, {
    title: 'Data Structures — Quiz 3',
    course: 'CS 201',
    minutes,
    questions: DATA_STRUCTURES,
    editedAt: new Date(weekBefore - 10 * MINUTE_MS),
  });
  const quiz = { ownerId, version, questions, minutes };
  // The earlier run: a smaller class that did a little worse, and no monitoring events.
  const earlier = STUDENTS.slice(0, 30).map((student) => ({
    ...student,
    score: Math.max(0, student.score - 1),
    flags: [],
    events: [],
  }));
  await createQuizSession(tx, {
    ...quiz,
    twoPm: weekBefore,
    joinCode: '271604',
    students: earlier,
    seed: 7,
  });
  await createQuizSession(tx, {
    ...quiz,
    twoPm: yesterday,
    joinCode: '482913',
    students: STUDENTS,
    seed: 3,
  });
}

interface DemoQuizSession {
  ownerId: string;
  version: ExamVersion;
  questions: Question[];
  minutes: number;
  /** 14:00 UTC of the day it ran. */
  twoPm: number;
  joinCode: string;
  students: DemoStudent[];
  seed: number;
}

async function createQuizSession(tx: Tx, demo: DemoQuizSession): Promise<void> {
  const { ownerId, version, questions, minutes, twoPm } = demo;
  const startedAt = new Date(twoPm + SESSION_START_SEC * 1000);
  const endsAt = new Date(startedAt.getTime() + minutes * MINUTE_MS);
  const session = await tx.examSession.create({
    data: {
      examId: version.examId,
      versionId: version.id,
      ownerId,
      mode: 'live',
      state: 'ended',
      joinCode: demo.joinCode,
      timeLimitSec: minutes * 60,
      startedAt,
      endsAt,
      endedAt: endsAt,
      endedReason: 'time',
      // The mockup shows full-screen flags, which only strict monitoring records.
      settings: { ...SETTINGS, monitoring: 'strict' },
      maxStudents: MAX_STUDENTS_PER_SESSION,
      createdAt: new Date(twoPm - 10 * MINUTE_MS),
    },
  });

  const random = createRandom(demo.seed);
  for (const [index, student] of demo.students.entries()) {
    await createResult(tx, { student, index, session, version, questions, twoPm, random });
  }
}

interface DemoResult {
  student: DemoStudent;
  index: number;
  session: ExamSession;
  version: ExamVersion;
  questions: Question[];
  twoPm: number;
  random: () => number;
}

async function createResult(tx: Tx, demo: DemoResult): Promise<void> {
  const { student, index, session, version, questions, twoPm, random } = demo;
  const startedAt = new Date(twoPm + student.startSec * 1000);
  const submittedAt = new Date(startedAt.getTime() + student.durationSec * 1000);
  const late = student.startSec > SESSION_START_SEC;
  const flags = student.flags ?? [];
  const events = student.events ?? [];

  const participant = await tx.participant.create({
    data: {
      sessionId: session.id,
      name: student.name,
      nameKey: student.name.toLowerCase(),
      tokenHash: sha256(randomUUID()),
      // Everybody else waited in the lobby, from 13:52 on.
      joinedAt: late ? startedAt : new Date(twoPm - 8 * MINUTE_MS + index * 10_000),
      lastSeenAt: submittedAt,
    },
  });

  const order = shuffle(questions, random);
  const optionOrders = questions
    .filter(({ type }) => type === 'mcq')
    .map(({ id, options }) => {
      const ids = (options as { id: string }[]).map((option) => option.id);
      return [id, shuffle(ids, random)];
    });
  await tx.attempt.create({
    data: {
      participantId: participant.id,
      sessionId: session.id,
      versionId: version.id,
      questionOrder: order.map(({ id }) => id),
      optionOrders: Object.fromEntries(optionOrders),
      status: 'submitted',
      startedAt,
      deadlineAt: session.endsAt,
      submittedAt,
      submitReason: student.timeUp ? 'time_up' : 'student',
      submitKey: student.timeUp ? null : randomUUID(),
      score: student.score,
      maxScore: version.totalPoints,
      durationSec: student.durationSec,
      violationCount: flags.length,
      answers: { createMany: { data: createAnswers(order, student, startedAt, random) } },
      integrityEvents: {
        createMany: {
          data: [
            ...flags.map(({ type, atSec, durationSec }) => ({
              type,
              at: new Date(twoPm + atSec * 1000),
              durationMs: durationSec * 1000,
            })),
            ...events.map(({ type, atSec }) => ({ type, at: new Date(twoPm + atSec * 1000) })),
          ],
        },
      },
    },
  });
}

/** As many right answers as the score, with the hard questions missed most often. */
function createAnswers(
  order: Question[],
  student: DemoStudent,
  startedAt: Date,
  random: () => number,
): Prisma.AnswerCreateManyAttemptInput[] {
  const missed = pickWeighted(
    order,
    order.length - student.score,
    (question) => demoOf(question).difficulty,
    random,
  );
  // Harder questions take longer: each gets a share of the time weighted by its difficulty.
  const weightOf = (question: Question) => 0.5 + demoOf(question).difficulty;
  const totalWeight = order.reduce((sum, question) => sum + weightOf(question), 0);
  let elapsedMs = 0;
  const answers = order.map((question, index) => {
    const right = !missed.has(question);
    const timeSpentMs = Math.floor((student.durationSec * 1000 * weightOf(question)) / totalWeight);
    elapsedMs += timeSpentMs;
    return {
      questionId: question.id,
      response: responseTo(demoOf(question), right),
      clientSeq: index + 1,
      savedAt: new Date(startedAt.getTime() + elapsedMs),
      timeSpentMs,
      isCorrect: right,
      pointsAwarded: right ? question.points : 0,
    };
  });
  // Students who ran out of time never reached what they missed near the end.
  const reached = student.timeUp ? order.length - 3 : order.length;
  return answers.filter(({ isCorrect }, index) => isCorrect || index < reached);
}

function demoOf(question: Question): DemoResultQuestion {
  const demo = DATA_STRUCTURES[question.position - 1];
  if (!demo) throw new Error(`No demo question at position ${question.position}`);
  return demo;
}

function responseTo(question: DemoResultQuestion, right: boolean): Prisma.InputJsonObject {
  if (!right) return question.wrong;
  const { correct } = question;
  if (!correct) throw new Error(`No correct answer for: ${question.stem}`);
  return 'accepted' in correct ? { text: correct.accepted[0] ?? '' } : correct;
}

/** The first such weekday at least two days away, at `hour` UTC. */
function nextWeekday(now: Date, weekday: number, hour: number): Date {
  const date = new Date(now);
  date.setUTCHours(hour, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + 2);
  while (date.getUTCDay() !== weekday) date.setUTCDate(date.getUTCDate() + 1);
  return date;
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
