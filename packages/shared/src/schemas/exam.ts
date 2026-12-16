import { z } from 'zod';
import {
  MAX_COURSE_LENGTH,
  MAX_EXAM_TITLE_LENGTH,
  MAX_INSTRUCTIONS_LENGTH,
  MAX_TIME_LIMIT_SEC,
  MIN_TIME_LIMIT_SEC,
} from '../constants';
import { PLANS } from '../plans';
import { publishedQuestionSchema } from './question';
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
