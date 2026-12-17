import { z } from 'zod';
import {
  MAX_COURSE_LENGTH,
  MAX_EXAM_TITLE_LENGTH,
  MAX_INSTRUCTIONS_LENGTH,
  MAX_TIME_LIMIT_SEC,
  MIN_TIME_LIMIT_SEC,
} from '../constants';
import { PLANS } from '../plans';
import type { SessionMode, SessionState } from '../types/realtime';
import { publishedQuestionSchema, questionSchema } from './question';
import { clearableText, limitedText } from './text';

export const EXAM_TITLE_MESSAGE = 'Add an exam title.';
export const TIME_LIMIT_MESSAGE = 'Set a time limit between 1 minute and 8 hours.';

const titleSchema = limitedText(MAX_EXAM_TITLE_LENGTH).min(1, EXAM_TITLE_MESSAGE);
const timeLimitSchema = z
  .int(TIME_LIMIT_MESSAGE)
  .min(MIN_TIME_LIMIT_SEC, TIME_LIMIT_MESSAGE)
  .max(MAX_TIME_LIMIT_SEC, TIME_LIMIT_MESSAGE);

export const createExamSchema = z.strictObject({
  title: titleSchema,
  course: clearableText(MAX_COURSE_LENGTH).optional(),
  instructions: clearableText(MAX_INSTRUCTIONS_LENGTH).optional(),
  timeLimitSec: timeLimitSchema,
});
export type CreateExamInput = z.infer<typeof createExamSchema>;

export const updateExamSchema = createExamSchema
  .partial()
  .refine((changes) => Object.keys(changes).length > 0, 'Nothing to update.');
export type UpdateExamInput = z.infer<typeof updateExamSchema>;

/** Duplicating an exam: what the copy should change. Nothing, or no body, copies it as it is. */
export const duplicateExamSchema = createExamSchema.partial().optional();
export type DuplicateExamInput = z.infer<typeof duplicateExamSchema>;

/** What a teacher sees, worked out from the exam's sessions. Also the tabs of My exams. */
export const EXAM_DISPLAY_STATUSES = ['draft', 'scheduled', 'live', 'closed'] as const;
export type ExamDisplayStatus = (typeof EXAM_DISPLAY_STATUSES)[number];

/** Without a status: every exam. */
export const listExamsQuerySchema = z.strictObject({
  status: z.enum(EXAM_DISPLAY_STATUSES).optional(),
});
export type ListExamsQuery = z.infer<typeof listExamsQuerySchema>;

/** The session an exam's status comes from. */
const examSessionSchema = z.strictObject({
  id: z.uuid(),
  mode: z.enum(['live', 'scheduled'] satisfies SessionMode[]),
  state: z.enum([
    'lobby',
    'running',
    'paused',
    'scheduled',
    'open',
    'ended',
  ] satisfies SessionState[]),
  opensAt: z.iso.datetime().nullable(),
  closesAt: z.iso.datetime().nullable(),
  startedAt: z.iso.datetime().nullable(),
  endedAt: z.iso.datetime().nullable(),
  joinedCount: z.int(),
  attemptCount: z.int(),
});

const examFields = {
  id: z.uuid(),
  title: z.string(),
  course: z.string().nullable(),
  timeLimitSec: z.int(),
  status: z.enum(EXAM_DISPLAY_STATUSES),
  questionCount: z.int(),
  /** Null while the exam has no session. */
  session: examSessionSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

/** An exam in a list. Strict, so private columns can't slip in. */
export const examSchema = z.strictObject(examFields);
export type ExamDTO = z.infer<typeof examSchema>;

export const examListSchema = z.array(examSchema);

/** An exam in the builder, with its questions in order. Holds the answers: teachers only. */
export const examDetailSchema = z.strictObject({
  ...examFields,
  instructions: z.string().nullable(),
  questions: z.array(questionSchema),
});
export type ExamDetailDTO = z.infer<typeof examDetailSchema>;

/** What `exam_versions.snapshot` holds. It has the correct answers, so it never reaches a student. */
export const examSnapshotSchema = z.strictObject({
  title: titleSchema,
  instructions: z.string().max(MAX_INSTRUCTIONS_LENGTH).nullable(),
  timeLimitSec: timeLimitSchema,
  questions: z
    .array(publishedQuestionSchema)
    .min(1)
    .max(PLANS.free.questionsPerExam)
    .refine(
      (questions) => new Set(questions.map(({ id }) => id)).size === questions.length,
      'Question ids must be unique.',
    ),
});
export type ExamSnapshot = z.infer<typeof examSnapshotSchema>;
