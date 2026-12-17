import { z } from 'zod';
import {
  MAX_COURSE_LENGTH,
  MAX_EXAM_TITLE_LENGTH,
  MAX_INSTRUCTIONS_LENGTH,
  MAX_STRICT_VIOLATIONS,
  MAX_TIME_LIMIT_SEC,
  MIN_TIME_LIMIT_SEC,
} from '../constants';
import { PLANS } from '../plans';
import type { MonitoringLevel, SessionMode, SessionState } from '../types/realtime';
import { publishedQuestionSchema, questionSchema } from './question';
import { clearableText, limitedText } from './text';

export const EXAM_TITLE_MESSAGE = 'Add an exam title.';
export const STRICT_VIOLATIONS_MESSAGE = `Use a whole number from 1 to ${MAX_STRICT_VIOLATIONS}, or leave it empty.`;
export const TIME_LIMIT_MESSAGE = 'Set a time limit between 1 minute and 8 hours.';

const titleSchema = limitedText(MAX_EXAM_TITLE_LENGTH).min(1, EXAM_TITLE_MESSAGE);
export const timeLimitSchema = z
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

export const SESSION_MODES = ['live', 'scheduled'] as const satisfies SessionMode[];
export const SESSION_STATES = [
  'lobby',
  'running',
  'paused',
  'scheduled',
  'open',
  'ended',
] as const satisfies SessionState[];
export const MONITORING_LEVELS = ['off', 'standard', 'strict'] as const satisfies MonitoringLevel[];

/**
 * How the exam will be given: what the builder's Delivery card sets, what publishing starts from,
 * and what was chosen at the last publish. Auto-submit at the time limit is always on, so it is
 * not a choice.
 */
export const deliverySchema = z.strictObject({
  mode: z.enum(SESSION_MODES),
  shuffleQuestions: z.boolean(),
  shuffleOptions: z.boolean(),
  /** Live exams only. */
  allowLateJoin: z.boolean(),
  monitoring: z.enum(MONITORING_LEVELS),
  /** Strict monitoring only: violations before the exam submits itself. Null: never. */
  strictAutoSubmitAfter: z
    .int(STRICT_VIOLATIONS_MESSAGE)
    .min(1, STRICT_VIOLATIONS_MESSAGE)
    .max(MAX_STRICT_VIOLATIONS, STRICT_VIOLATIONS_MESSAGE)
    .nullable(),
});
export type Delivery = z.infer<typeof deliverySchema>;

export const DEFAULT_DELIVERY: Readonly<Delivery> = {
  mode: 'live',
  shuffleQuestions: true,
  shuffleOptions: true,
  allowLateJoin: true,
  monitoring: 'standard',
  strictAutoSubmitAfter: null,
};

const deliveryFields = deliverySchema.shape;
const storedDeliverySchema = z
  .object({
    mode: deliveryFields.mode.catch(DEFAULT_DELIVERY.mode),
    shuffleQuestions: deliveryFields.shuffleQuestions.catch(DEFAULT_DELIVERY.shuffleQuestions),
    shuffleOptions: deliveryFields.shuffleOptions.catch(DEFAULT_DELIVERY.shuffleOptions),
    allowLateJoin: deliveryFields.allowLateJoin.catch(DEFAULT_DELIVERY.allowLateJoin),
    monitoring: deliveryFields.monitoring.catch(DEFAULT_DELIVERY.monitoring),
    strictAutoSubmitAfter: deliveryFields.strictAutoSubmitAfter.catch(
      DEFAULT_DELIVERY.strictAutoSubmitAfter,
    ),
  })
  .catch({ ...DEFAULT_DELIVERY });

/** The delivery part of `exams.default_settings`. What was never set gets its default. */
export const deliveryOf = (defaultSettings: unknown): Delivery =>
  storedDeliverySchema.parse(defaultSettings);

/** The session an exam's status comes from. */
const examSessionSchema = z.strictObject({
  id: z.uuid(),
  mode: z.enum(SESSION_MODES),
  state: z.enum(SESSION_STATES),
  joinCode: z.string(),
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
  delivery: deliverySchema,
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
