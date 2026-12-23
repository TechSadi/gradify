import { z } from 'zod';
import {
  MAX_ACCEPTED_ANSWERS,
  MAX_ACCEPTED_ANSWER_LENGTH,
  MAX_EXPLANATION_LENGTH,
  MAX_MCQ_OPTIONS,
  MAX_OPTION_ID_LENGTH,
  MAX_OPTION_LENGTH,
  MAX_QUESTION_POINTS,
  MAX_STEM_LENGTH,
  MIN_MCQ_OPTIONS,
  MIN_QUESTION_POINTS,
} from '../constants';
import { PLANS } from '../plans';
import { clearableText, hasNoNul, limitedText, NUL_MESSAGE } from './text';

/**
 * Questions as teachers edit them and as a version freezes them. Both hold the correct answer,
 * so neither may reach a student.
 */

export const QUESTION_TYPES = ['mcq', 'true_false', 'fill_blank'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

/** How a typed answer is compared with the accepted ones. Only fill in the blank uses it. */
export const matchRulesSchema = z.strictObject({
  caseSensitive: z.boolean(),
  ignoreAccents: z.boolean(),
  ignorePunctuation: z.boolean(),
});
export type MatchRules = z.infer<typeof matchRulesSchema>;

export const DEFAULT_MATCH_RULES: Readonly<MatchRules> = {
  caseSensitive: false,
  ignoreAccents: true,
  ignorePunctuation: false,
};

const optionIdSchema = z.string().min(1).max(MAX_OPTION_ID_LENGTH).refine(hasNoNul, NUL_MESSAGE);
/** The id never changes, so shuffling can't change what an answer means. */
const optionSchema = z.strictObject({ id: optionIdSchema, text: limitedText(MAX_OPTION_LENGTH) });
export type QuestionOption = z.infer<typeof optionSchema>;

const hasUniqueIds = (items: readonly { id: string }[]) =>
  new Set(items.map(({ id }) => id)).size === items.length;

export const mcqOptionsSchema = z
  .array(optionSchema)
  .max(MAX_MCQ_OPTIONS)
  .refine(hasUniqueIds, 'Option ids must be unique.');
export const trueFalseOptionsSchema = z.tuple([z.literal(true), z.literal(false)]);
export const blankOptionsSchema = z.tuple([]);

export const choiceAnswerSchema = z.strictObject({ optionId: optionIdSchema });
export const trueFalseAnswerSchema = z.strictObject({ value: z.boolean() });
export const acceptedAnswerSchema = limitedText(MAX_ACCEPTED_ANSWER_LENGTH);

export const pointsSchema = z.int().min(MIN_QUESTION_POINTS).max(MAX_QUESTION_POINTS);

/** A fill in the blank question's accepted answers, as the builder saves them. */
export const blankCorrectSchema = z.strictObject({
  accepted: z.array(acceptedAnswerSchema).max(MAX_ACCEPTED_ANSWERS),
});

const draftFields = {
  stem: limitedText(MAX_STEM_LENGTH),
  matchRules: matchRulesSchema.default(() => ({ ...DEFAULT_MATCH_RULES })),
  points: pointsSchema,
  /** Stored for the teacher; v1 never shows it to students. */
  explanation: clearableText(MAX_EXPLANATION_LENGTH).default(null),
};

const draftMcqSchema = z.strictObject({
  type: z.literal('mcq'),
  ...draftFields,
  options: mcqOptionsSchema,
  correct: choiceAnswerSchema.nullable(),
});
const draftTrueFalseSchema = z.strictObject({
  type: z.literal('true_false'),
  ...draftFields,
  options: trueFalseOptionsSchema.default((): [true, false] => [true, false]),
  correct: trueFalseAnswerSchema.nullable(),
});
const draftBlankSchema = z.strictObject({
  type: z.literal('fill_blank'),
  ...draftFields,
  options: blankOptionsSchema.default((): [] => []),
  correct: blankCorrectSchema.nullable(),
});

/** The three kinds of draftQuestionSchema, for schemas that add fields to each. */
export const DRAFT_QUESTION_SCHEMAS = [
  draftMcqSchema,
  draftTrueFalseSchema,
  draftBlankSchema,
] as const;

/**
 * A question in the builder. It may be unfinished, because drafts save as the teacher types:
 * validateExam decides what is missing before publishing.
 */
export const draftQuestionSchema = z.discriminatedUnion('type', [
  draftMcqSchema,
  draftTrueFalseSchema,
  draftBlankSchema,
]);
export type DraftQuestion = z.infer<typeof draftQuestionSchema>;

export const QUESTION_SOURCES = ['manual', 'import'] as const;
export type QuestionSource = (typeof QUESTION_SOURCES)[number];

const storedFields = { id: z.uuid(), source: z.enum(QUESTION_SOURCES) };

/** A stored question, as the API returns it to the teacher who owns the exam. */
export const questionSchema = z.discriminatedUnion('type', [
  draftMcqSchema.extend(storedFields),
  draftTrueFalseSchema.extend(storedFields),
  draftBlankSchema.extend(storedFields),
]);
export type QuestionDTO = z.infer<typeof questionSchema>;

/** Every question of the exam, in its new order. */
export const questionOrderSchema = z.strictObject({
  questionIds: z
    .array(z.uuid())
    .min(1)
    .max(PLANS.free.questionsPerExam)
    .refine((ids) => new Set(ids).size === ids.length, 'Question ids must be unique.'),
});
export type QuestionOrderInput = z.infer<typeof questionOrderSchema>;

const publishedFields = {
  id: z.uuid(),
  stem: limitedText(MAX_STEM_LENGTH).min(1),
  matchRules: matchRulesSchema,
  points: pointsSchema,
};

/** A question frozen in an exam version. Grading relies on it being complete. */
export const publishedQuestionSchema = z.discriminatedUnion('type', [
  z
    .strictObject({
      type: z.literal('mcq'),
      ...publishedFields,
      options: mcqOptionsSchema
        .min(MIN_MCQ_OPTIONS)
        .refine((options) => options.every(({ text }) => text !== ''), 'Options need text.'),
      correct: choiceAnswerSchema,
    })
    .refine(
      ({ options, correct }) => options.some(({ id }) => id === correct.optionId),
      'The correct answer must be one of the options.',
    ),
  z.strictObject({
    type: z.literal('true_false'),
    ...publishedFields,
    options: trueFalseOptionsSchema,
    correct: trueFalseAnswerSchema,
  }),
  z.strictObject({
    type: z.literal('fill_blank'),
    ...publishedFields,
    options: blankOptionsSchema,
    correct: z.strictObject({
      accepted: z.array(acceptedAnswerSchema.min(1)).min(1).max(MAX_ACCEPTED_ANSWERS),
    }),
  }),
]);
export type PublishedQuestion = z.infer<typeof publishedQuestionSchema>;
