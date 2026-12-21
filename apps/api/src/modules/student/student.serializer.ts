import {
  type AttemptResult,
  answerResponseSchema,
  attemptResultSchema,
  type ExamSnapshot,
  examSnapshotSchema,
  MONITORING_LEVELS,
  type MonitoringLevel,
  percentOf,
  type PublishedQuestion,
  type StudentAttempt,
  type StudentQuestion,
  type StudentSessionInfo,
  toStudentQuestion,
} from '@gradify/shared';
import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import { stateAt } from '../exams/examStatus';
import { ACCESS_SELECT } from './access';

/** Everything join and lookup read of a session. The snapshot never leaves this module. */
export const STUDENT_SESSION_SELECT = {
  ...ACCESS_SELECT,
  id: true,
  joinCode: true,
  mode: true,
  timeLimitSec: true,
  maxStudents: true,
  settings: true,
  version: { select: { questionCount: true, snapshot: true } },
  owner: { select: { name: true } },
} as const satisfies Prisma.ExamSessionSelect;

export type StudentSessionRow = Prisma.ExamSessionGetPayload<{
  select: typeof STUDENT_SESSION_SELECT;
}>;

// Only the title and instructions are read from the snapshot; the rest of it (answers included)
// is dropped here. Versions published before instructions were frozen have none.
const snapshotTextSchema = z.object({
  title: z.string(),
  instructions: z.string().nullish(),
});

/** The title of the exam version the session runs. */
export function examTitleOf(row: Pick<StudentSessionRow, 'version'>): string {
  return snapshotTextSchema.parse(row.version.snapshot).title;
}

function instructionsOf(row: Pick<StudentSessionRow, 'version'>): string | null {
  return snapshotTextSchema.parse(row.version.snapshot).instructions ?? null;
}

// Only monitoring is read from the settings; anything unreadable is the default.
const monitoringSchema = z
  .object({ monitoring: z.enum(MONITORING_LEVELS).catch('standard') })
  .catch({ monitoring: 'standard' });

function monitoringOf(settings: Prisma.JsonValue): MonitoringLevel {
  return monitoringSchema.parse(settings).monitoring;
}

/**
 * The only builder of StudentSessionInfo (docs/SECURITY.md, Answer secrecy): the version's title
 * and question count, the teacher's name, the timing and the monitoring level, which students
 * read before Start. Never other settings, limits or answers.
 * The state is the one at `now`, not the stored one.
 */
export function toStudentSessionInfo(row: StudentSessionRow, now: number): StudentSessionInfo {
  return {
    sessionId: row.id,
    joinCode: row.joinCode,
    mode: row.mode,
    state: stateAt(row, now),
    examTitle: examTitleOf(row),
    teacherName: row.owner.name,
    questionCount: row.version.questionCount,
    timeLimitSec: row.timeLimitSec,
    opensAt: row.opensAt?.toISOString() ?? null,
    closesAt: row.closesAt?.toISOString() ?? null,
    instructions: instructionsOf(row),
    monitoring: monitoringOf(row.settings),
  };
}

// ---------------------------------------------------------------------------
// The attempt (docs/ARCHITECTURE.md, What the student receives)
// ---------------------------------------------------------------------------

/** Everything the attempt payload reads. The snapshot and settings never leave this module. */
export const STUDENT_ATTEMPT_SELECT = {
  id: true,
  status: true,
  startedAt: true,
  deadlineAt: true,
  questionOrder: true,
  optionOrders: true,
  version: { select: { snapshot: true } },
  session: { select: { ...ACCESS_SELECT, settings: true, pausedAt: true } },
  answers: { select: { questionId: true, response: true, clientSeq: true } },
} as const satisfies Prisma.AttemptSelect;

export type StudentAttemptRow = Prisma.AttemptGetPayload<{
  select: typeof STUDENT_ATTEMPT_SELECT;
}>;

const questionOrderSchema = z.array(z.string());
const optionOrdersSchema = z.record(z.string(), z.array(z.string()));

/** In the attempt's order; options the order doesn't list keep their place after it. */
function reorder<T extends { id: string }>(items: readonly T[], order: readonly string[]): T[] {
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...items].sort(
    (a, b) =>
      (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER),
  );
}

/**
 * The questions in the attempt's order, options in its option order, numbered from 1. The fields
 * are copied by the shared toStudentQuestion, so no answer key can reach the student.
 */
export function toStudentQuestions(
  snapshot: Pick<ExamSnapshot, 'questions'>,
  questionOrder: readonly string[],
  optionOrders: Readonly<Record<string, readonly string[]>>,
): StudentQuestion[] {
  const byId = new Map(snapshot.questions.map((question) => [question.id, question]));
  return questionOrder
    .flatMap((id) => byId.get(id) ?? [])
    .map((question, index): StudentQuestion => {
      const ordered: PublishedQuestion =
        question.type === 'mcq'
          ? { ...question, options: reorder(question.options, optionOrders[question.id] ?? []) }
          : question;
      return toStudentQuestion(ordered, index + 1);
    });
}

/** The only builder of the student's attempt payload (docs/SECURITY.md, Answer secrecy). */
export function toStudentAttempt(row: StudentAttemptRow, now: number): StudentAttempt {
  const snapshot = examSnapshotSchema.parse(row.version.snapshot);
  const questions = toStudentQuestions(
    snapshot,
    questionOrderSchema.parse(row.questionOrder),
    optionOrdersSchema.parse(row.optionOrders),
  );
  const answers: StudentAttempt['answers'] = {};
  for (const { questionId, response, clientSeq } of row.answers) {
    const parsed = answerResponseSchema.safeParse(response);
    if (parsed.success) answers[questionId] = { response: parsed.data, clientSeq };
  }
  return {
    attempt: {
      id: row.id,
      status: row.status,
      startedAt: row.startedAt?.getTime() ?? null,
      deadlineAt: row.deadlineAt?.getTime() ?? null,
      questionCount: questions.length,
    },
    questions,
    answers,
    flags: [],
    serverNow: now,
    monitoring: monitoringOf(row.session.settings),
    instructions: snapshot.instructions,
    session: {
      state: stateAt(row.session, now),
      pausedAt: row.session.pausedAt?.getTime() ?? null,
    },
  };
}

// ---------------------------------------------------------------------------
// The result (docs/ARCHITECTURE.md, Submit)
// ---------------------------------------------------------------------------

/** Everything the result reads: no answers, no snapshot. */
export const ATTEMPT_RESULT_SELECT = {
  id: true,
  submitReason: true,
  score: true,
  maxScore: true,
} as const satisfies Prisma.AttemptSelect;

export type AttemptResultRow = Prisma.AttemptGetPayload<{ select: typeof ATTEMPT_RESULT_SELECT }>;

/**
 * The only builder of the result a student sees: the score only (decided). Checked against the
 * strict schema, so nothing else can be added by mistake. Only for a submitted attempt.
 */
export function toAttemptResult(row: AttemptResultRow): AttemptResult {
  if (row.submitReason === null || row.score === null) {
    throw new Error(`Attempt ${row.id} has no result yet`);
  }
  const score = Number(row.score);
  const maxScore = Number(row.maxScore);
  return attemptResultSchema.parse({
    attemptId: row.id,
    reason: row.submitReason,
    score,
    maxScore,
    percent: percentOf(score, maxScore),
  });
}
