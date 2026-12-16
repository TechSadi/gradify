import { type DraftQuestion, type QuestionDTO, questionSchema } from '@gradify/shared';
import { Prisma } from '../../generated/prisma/client';

export const QUESTION_SELECT = {
  id: true,
  type: true,
  stem: true,
  options: true,
  correct: true,
  matchRules: true,
  points: true,
  explanation: true,
  source: true,
} as const satisfies Prisma.QuestionSelect;

export type QuestionRow = Prisma.QuestionGetPayload<{ select: typeof QUESTION_SELECT }>;

/**
 * A question for the teacher who owns it, with the correct answer. Never for students: they get
 * modules/student/student.serializer.ts. Parsing gives the JSON columns their types.
 */
export function toQuestionDTO(row: QuestionRow): QuestionDTO {
  return questionSchema.parse({
    id: row.id,
    type: row.type,
    stem: row.stem,
    options: row.options,
    correct: row.correct,
    matchRules: row.matchRules,
    points: row.points,
    explanation: row.explanation,
    source: row.source,
  });
}

/** The columns a teacher edits. */
export function toQuestionData(question: DraftQuestion) {
  return {
    type: question.type,
    stem: question.stem,
    options: question.options,
    // A plain null would be stored as the JSON value null.
    correct: question.correct ?? Prisma.DbNull,
    matchRules: question.matchRules,
    points: question.points,
    explanation: question.explanation,
  } satisfies Prisma.QuestionUncheckedUpdateManyInput;
}

export const QUESTION_COPY_SELECT = {
  ...QUESTION_SELECT,
  importConfidence: true,
} as const satisfies Prisma.QuestionSelect;

type QuestionCopyRow = Prisma.QuestionGetPayload<{ select: typeof QUESTION_COPY_SELECT }>;

/** A new row with the same content. It belongs to no import draft: that became the original. */
export function toQuestionCopy(row: QuestionCopyRow) {
  return {
    ...toQuestionData(toQuestionDTO(row)),
    source: row.source,
    importConfidence: row.importConfidence,
  };
}
