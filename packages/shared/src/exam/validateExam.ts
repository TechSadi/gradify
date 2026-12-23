import {
  MAX_ACCEPTED_ANSWERS,
  MAX_ACCEPTED_ANSWER_LENGTH,
  MAX_MCQ_OPTIONS,
  MAX_QUESTION_POINTS,
  MAX_TIME_LIMIT_SEC,
  MIN_MCQ_OPTIONS,
  MIN_QUESTION_POINTS,
  MIN_TIME_LIMIT_SEC,
} from '../constants';
import { collapseSpaces, normalize } from '../grading/normalize';
import { PLANS } from '../plans';
import { EXAM_TITLE_MESSAGE, TIME_LIMIT_MESSAGE } from '../schemas/exam';
import type { DraftQuestion } from '../schemas/question';

type WithoutExplanation<Q> = Q extends DraftQuestion ? Omit<Q, 'explanation'> : never;
/** One question's content, without its id: what validateQuestion checks. */
export type QuestionContent = WithoutExplanation<DraftQuestion>;
export type QuestionToValidate = QuestionContent & { id: string };

export interface ExamToValidate {
  title: string;
  timeLimitSec: number | null;
  /** In the order students get them without shuffling: messages use that number. */
  questions: readonly QuestionToValidate[];
}

const MAX_QUESTIONS = PLANS.free.questionsPerExam;

const MESSAGES = {
  title_missing: EXAM_TITLE_MESSAGE,
  time_limit_invalid: TIME_LIMIT_MESSAGE,
  questions_missing: 'Add at least one question.',
  too_many_questions: `Use ${MAX_QUESTIONS} questions or fewer.`,
  stem_missing: 'Add the question text.',
  points_invalid: `Points must be a whole number from ${MIN_QUESTION_POINTS} to ${MAX_QUESTION_POINTS}.`,
  too_few_options: `Add at least ${MIN_MCQ_OPTIONS} options.`,
  too_many_options: `Use ${MAX_MCQ_OPTIONS} options or fewer.`,
  option_empty: 'Fill in or remove the empty option.',
  correct_missing: 'Choose the correct answer.',
  accepted_missing: 'Add at least one accepted answer.',
  too_many_accepted: `Use ${MAX_ACCEPTED_ANSWERS} accepted answers or fewer.`,
  accepted_too_long: `Use ${MAX_ACCEPTED_ANSWER_LENGTH} characters or fewer for each accepted answer.`,
  accepted_empty: 'Accepted answers can’t be blank or only ignored punctuation.',
} as const;

export type ExamIssueCode = keyof typeof MESSAGES | 'options_identical';

export interface ExamIssue {
  /** Missing when the issue is about the exam itself. */
  questionId?: string;
  code: ExamIssueCode;
  message: string;
}

export interface ExamValidation {
  ok: boolean;
  issues: ExamIssue[];
}

const isWholeNumber = (value: number | null, min: number, max: number) =>
  Number.isInteger(value) && value !== null && value >= min && value <= max;

const hasDuplicates = (values: readonly string[]) => new Set(values).size < values.length;

/** The codes of everything wrong with one question, in the order the checklist lists them. */
export function questionIssueCodes(question: QuestionContent): ExamIssueCode[] {
  const codes: ExamIssueCode[] = [];
  const check = (failed: boolean, code: ExamIssueCode) => {
    if (failed) codes.push(code);
  };

  check(question.stem.trim() === '', 'stem_missing');

  switch (question.type) {
    case 'mcq': {
      const { options, correct } = question;
      // Case, accents and symbols can be what the question is about, so only spaces are ignored.
      const texts = options.map(({ text }) => collapseSpaces(text));
      check(options.length < MIN_MCQ_OPTIONS, 'too_few_options');
      check(options.length > MAX_MCQ_OPTIONS, 'too_many_options');
      check(texts.includes(''), 'option_empty');
      check(hasDuplicates(texts.filter((text) => text !== '')), 'options_identical');
      check(!options.some(({ id }) => id === correct?.optionId), 'correct_missing');
      break;
    }
    case 'true_false':
      check(question.correct === null, 'correct_missing');
      break;
    case 'fill_blank': {
      const accepted = question.correct?.accepted ?? [];
      check(accepted.length === 0, 'accepted_missing');
      check(accepted.length > MAX_ACCEPTED_ANSWERS, 'too_many_accepted');
      check(
        accepted.some((answer) => answer.trim().length > MAX_ACCEPTED_ANSWER_LENGTH),
        'accepted_too_long',
      );
      // No student's answer could match these.
      check(
        accepted.some((answer) => normalize(answer, question.matchRules) === ''),
        'accepted_empty',
      );
      break;
    }
  }

  check(
    !isWholeNumber(question.points, MIN_QUESTION_POINTS, MAX_QUESTION_POINTS),
    'points_invalid',
  );
  return codes;
}

const questionMessage = (code: ExamIssueCode, number: number | undefined) => {
  if (code !== 'options_identical') return MESSAGES[code];
  return number === undefined
    ? 'This question has two identical options'
    : `Question ${number} has two identical options`;
};

/**
 * What stops one question from being published, as the builder words it. `number` is its place
 * in the exam (1-based), used by the identical-options message. Approving an imported draft
 * checks the same.
 */
export function validateQuestion(question: QuestionContent, number?: number): string[] {
  return questionIssueCodes(question).map((code) => questionMessage(code, number));
}

/**
 * Everything that stops an exam from being published. The builder shows it while the teacher
 * writes, and the API checks it again at publish.
 */
export function validateExam({ title, timeLimitSec, questions }: ExamToValidate): ExamValidation {
  const issues: ExamIssue[] = [];
  const addExamIssue = (code: keyof typeof MESSAGES) =>
    issues.push({ code, message: MESSAGES[code] });

  if (title.trim() === '') addExamIssue('title_missing');
  if (!isWholeNumber(timeLimitSec, MIN_TIME_LIMIT_SEC, MAX_TIME_LIMIT_SEC)) {
    addExamIssue('time_limit_invalid');
  }
  if (questions.length === 0) addExamIssue('questions_missing');
  if (questions.length > MAX_QUESTIONS) addExamIssue('too_many_questions');

  questions.forEach((question, index) => {
    for (const code of questionIssueCodes(question)) {
      issues.push({ questionId: question.id, code, message: questionMessage(code, index + 1) });
    }
  });

  return { ok: issues.length === 0, issues };
}
