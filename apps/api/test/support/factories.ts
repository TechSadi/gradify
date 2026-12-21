import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import {
  DEFAULT_DELIVERY,
  type ExamSnapshot,
  examSnapshotSchema,
  GRACE_SEC,
  type SessionSettings,
} from '@gradify/shared';
import type { Prisma } from '../../src/generated/prisma/client';
import type { Tx } from '../../src/prisma/prisma.service';

export function createTeacher(db: Tx, data: Partial<Prisma.UserUncheckedCreateInput> = {}) {
  return db.user.create({
    data: { email: `${randomUUID()}@example.com`, name: 'Test Teacher', ...data },
  });
}

export function createExam(
  db: Tx,
  ownerId: string,
  data: Partial<Prisma.ExamUncheckedCreateInput> = {},
) {
  return db.exam.create({ data: { ownerId, title: 'Test exam', timeLimitSec: 900, ...data } });
}

/** A true/false question without an answer yet. Positions must differ within an exam. */
export function createQuestion(
  db: Tx,
  examId: string,
  data: Partial<Prisma.QuestionUncheckedCreateInput> = {},
) {
  return db.question.create({
    data: {
      examId,
      position: 1,
      type: 'true_false',
      stem: 'A tree has no cycles.',
      options: [true, false],
      ...data,
    },
  });
}

export function createVersion(
  db: Tx,
  exam: { id: string; ownerId: string },
  data: Partial<Prisma.ExamVersionUncheckedCreateInput> = {},
) {
  return db.examVersion.create({
    data: {
      examId: exam.id,
      versionNo: 1,
      snapshot: { title: 'Test exam', questions: [] },
      totalPoints: 1,
      questionCount: 1,
      contentHash: randomUUID(),
      publishedBy: exam.ownerId,
      ...data,
    },
  });
}

const { mode: _mode, ...DEFAULT_CHOICES } = DEFAULT_DELIVERY;

/** Valid `exam_sessions.settings`: the default delivery and what is always on. */
export const DEFAULT_SESSION_SETTINGS: SessionSettings = {
  ...DEFAULT_CHOICES,
  autoSubmitAtZero: true,
  oneMinuteSound: true,
  showScoreAfterSubmit: true,
  graceSec: GRACE_SEC,
};

export function createSession(
  db: Tx,
  version: { id: string; examId: string; publishedBy: string },
  data: Partial<Prisma.ExamSessionUncheckedCreateInput> = {},
) {
  return db.examSession.create({
    data: {
      examId: version.examId,
      versionId: version.id,
      ownerId: version.publishedBy,
      mode: 'live',
      state: 'lobby',
      joinCode: String(randomInt(1_000_000)).padStart(6, '0'),
      timeLimitSec: 900,
      settings: { ...DEFAULT_SESSION_SETTINGS },
      maxStudents: 150,
      ...data,
    },
  });
}

/** A student who joined and started. */
export async function createAttempt(
  db: Tx,
  session: { id: string; versionId: string },
  data: Partial<Prisma.AttemptUncheckedCreateInput> = {},
) {
  const name = `Student ${randomUUID()}`;
  const participant = await db.participant.create({
    data: {
      sessionId: session.id,
      name,
      nameKey: name.toLowerCase(),
      tokenHash: randomUUID(),
    },
  });
  return db.attempt.create({
    data: {
      participantId: participant.id,
      sessionId: session.id,
      versionId: session.versionId,
      questionOrder: [],
      optionOrders: {},
      status: 'in_progress',
      maxScore: 15,
      ...data,
    },
  });
}

/** A teacher with one exam, published and run once by one student who answered. */
export async function createHistory(db: Tx) {
  const teacher = await createTeacher(db);
  const exam = await createExam(db, teacher.id);
  const version = await createVersion(db, exam);
  await db.exam.update({ where: { id: exam.id }, data: { currentVersionId: version.id } });
  const session = await createSession(db, version);
  const attempt = await createAttempt(db, session);
  await db.answer.create({
    data: {
      attemptId: attempt.id,
      questionId: randomUUID(),
      response: { value: true },
      clientSeq: 1,
    },
  });
  return { teacher, exam, version, session, attempt };
}

const RULES = { caseSensitive: false, ignoreAccents: true, ignorePunctuation: false };

/**
 * A valid frozen version (examSnapshotSchema) of three questions with fresh UUIDs and their
 * answer keys: multiple choice (2 points), true/false (1) and fill in the blank (2).
 */
export function examSnapshot(overrides: Partial<ExamSnapshot> = {}): ExamSnapshot {
  return examSnapshotSchema.parse({
    title: 'Data Structures',
    instructions: 'Answer every question. No notes.',
    timeLimitSec: 1800,
    questions: [
      {
        id: randomUUID(),
        type: 'mcq',
        stem: 'Which structure is last in, first out?',
        points: 2,
        matchRules: RULES,
        options: [
          { id: 'o1', text: 'Queue' },
          { id: 'o2', text: 'Stack' },
          { id: 'o3', text: 'Heap' },
        ],
        correct: { optionId: 'o2' },
      },
      {
        id: randomUUID(),
        type: 'true_false',
        stem: 'A tree has no cycles.',
        points: 1,
        matchRules: RULES,
        options: [true, false],
        correct: { value: true },
      },
      {
        id: randomUUID(),
        type: 'fill_blank',
        stem: 'A FIFO structure is a ___.',
        points: 2,
        matchRules: RULES,
        options: [],
        correct: { accepted: ['queue', 'a queue'] },
      },
    ],
    ...overrides,
  });
}

/**
 * A teacher's published exam (examSnapshot unless given) with one session: scheduled and open
 * by default.
 */
export async function createExamSession(
  db: Tx,
  data: Partial<Prisma.ExamSessionUncheckedCreateInput> = {},
  snapshot: ExamSnapshot = examSnapshot(),
) {
  const teacher = await createTeacher(db, { emailVerifiedAt: new Date() });
  const exam = await createExam(db, teacher.id);
  const version = await createVersion(db, exam, {
    snapshot,
    totalPoints: snapshot.questions.reduce((total, { points }) => total + points, 0),
    questionCount: snapshot.questions.length,
  });
  const session = await createSession(db, version, {
    mode: 'scheduled',
    state: 'scheduled',
    opensAt: new Date(Date.now() - 3_600_000),
    closesAt: new Date(Date.now() + 3_600_000),
    timeLimitSec: 1800,
    ...data,
  });
  return { teacher, exam, version, session, snapshot };
}

/** A student who joined the session; `tokenHash` is the hash of their participant token. */
export function createParticipant(db: Tx, sessionId: string) {
  const name = `Student ${randomUUID()}`;
  return db.participant.create({
    data: {
      sessionId,
      name,
      nameKey: name.toLowerCase(),
      tokenHash: createHash('sha256').update(randomBytes(32)).digest('hex'),
    },
  });
}
