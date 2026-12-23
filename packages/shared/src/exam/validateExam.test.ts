import { describe, expect, it } from 'vitest';
import { DEFAULT_MATCH_RULES } from '../schemas/question';
import { validateExam, validateQuestion } from './validateExam';
import type { ExamToValidate, QuestionToValidate } from './validateExam';

const common = { matchRules: DEFAULT_MATCH_RULES, points: 1 };
const options = (...texts: string[]) => texts.map((text, index) => ({ id: `o${index + 1}`, text }));

const mcq = {
  ...common,
  id: 'mcq',
  type: 'mcq',
  stem: 'Which data structure follows the Last-In, First-Out (LIFO) principle?',
  options: options('Queue', 'Stack', 'Linked list', 'Binary tree'),
  correct: { optionId: 'o2' },
} satisfies QuestionToValidate;

const trueFalse = {
  ...common,
  id: 'tf',
  type: 'true_false',
  stem: 'In a binary search tree, every left child is smaller than its parent.',
  options: [true, false],
  correct: { value: false },
} satisfies QuestionToValidate;

const blank = {
  ...common,
  id: 'blank',
  type: 'fill_blank',
  stem: 'The time complexity of binary search on a sorted array is O(_____).',
  options: [],
  correct: { accepted: ['log n', 'logn'] },
} satisfies QuestionToValidate;

const exam = (...questions: QuestionToValidate[]): ExamToValidate => ({
  title: 'Data Structures — Quiz 3',
  timeLimitSec: 900,
  questions,
});

const OK = { ok: true, issues: [] };
const messages = (value: ExamToValidate) =>
  validateExam(value).issues.map(({ message }) => message);

describe('validateExam', () => {
  it('passes a complete exam', () => {
    expect(validateExam(exam(mcq, trueFalse, blank))).toEqual(OK);
  });

  it("finds the missing answer key in the mockup's exam", () => {
    const edges = { ...blank, id: 'edges', correct: { accepted: [] } };
    expect(validateExam(exam(mcq, trueFalse, blank, edges))).toEqual({
      ok: false,
      issues: [
        {
          questionId: 'edges',
          code: 'accepted_missing',
          message: 'Add at least one accepted answer.',
        },
      ],
    });
  });

  it('lists every issue, the exam first and then the questions in order', () => {
    const result = validateExam({
      title: ' ',
      timeLimitSec: null,
      questions: [
        { ...blank, correct: null },
        { ...mcq, stem: '', correct: null },
      ],
    });
    expect(result.ok).toBe(false);
    expect(result.issues.map(({ questionId, code }) => [questionId, code])).toEqual([
      [undefined, 'title_missing'],
      [undefined, 'time_limit_invalid'],
      ['blank', 'accepted_missing'],
      ['mcq', 'stem_missing'],
      ['mcq', 'correct_missing'],
    ]);
  });
});

describe('the exam', () => {
  it('needs a title', () => {
    expect(messages({ ...exam(mcq), title: '' })).toEqual(['Add an exam title.']);
  });

  it.each([null, 0, 59, 28_801, 60.5, Number.NaN])('refuses a time limit of %s', (timeLimitSec) => {
    expect(messages({ ...exam(mcq), timeLimitSec })).toEqual([
      'Set a time limit between 1 minute and 8 hours.',
    ]);
  });

  it.each([60, 28_800])('accepts a time limit of %i s', (timeLimitSec) => {
    expect(validateExam({ ...exam(mcq), timeLimitSec })).toEqual(OK);
  });

  it('needs 1 to 200 questions', () => {
    const many = (count: number) =>
      exam(...Array.from({ length: count }, (_, index) => ({ ...trueFalse, id: `q${index}` })));
    expect(messages(many(0))).toEqual(['Add at least one question.']);
    expect(validateExam(many(200))).toEqual(OK);
    expect(messages(many(201))).toEqual(['Use 200 questions or fewer.']);
  });
});

describe('every question', () => {
  it.each([mcq, trueFalse, blank])('needs text ($type)', (question) => {
    expect(messages(exam({ ...question, stem: ' \n' }))).toEqual(['Add the question text.']);
  });

  it.each([0, 101, 1.5, -1, Number.NaN])('refuses %s points', (points) => {
    expect(messages(exam({ ...mcq, points }))).toEqual([
      'Points must be a whole number from 1 to 100.',
    ]);
  });

  it.each([1, 100])('accepts %i points', (points) => {
    expect(validateExam(exam({ ...mcq, points }))).toEqual(OK);
  });
});

describe('multiple choice', () => {
  it.each([
    ['nothing is chosen', null],
    ['the chosen option was deleted', { optionId: 'o9' }],
  ])('needs a correct answer when %s', (_label, correct) => {
    expect(messages(exam({ ...mcq, correct }))).toEqual(['Choose the correct answer.']);
  });

  it('needs 2 to 6 options', () => {
    const withOptions = (...texts: string[]) =>
      exam({ ...mcq, options: options(...texts), correct: { optionId: 'o1' } });
    expect(messages(withOptions('a'))).toEqual(['Add at least 2 options.']);
    expect(validateExam(withOptions('a', 'b'))).toEqual(OK);
    expect(validateExam(withOptions('a', 'b', 'c', 'd', 'e', 'f'))).toEqual(OK);
    expect(messages(withOptions('a', 'b', 'c', 'd', 'e', 'f', 'g'))).toEqual([
      'Use 6 options or fewer.',
    ]);
  });

  it('reports empty options once, and not as identical', () => {
    expect(messages(exam({ ...mcq, options: options('Queue', 'Stack', '', ' ') }))).toEqual([
      'Fill in or remove the empty option.',
    ]);
  });

  it('names the question with identical options by its number', () => {
    const questions = Array.from({ length: 13 }, (_, index) => ({ ...trueFalse, id: `q${index}` }));
    const twice = { ...mcq, options: options('Queue', 'Stack', 'Stack', 'Stack') };
    expect(validateExam(exam(...questions, twice)).issues).toEqual([
      {
        questionId: 'mcq',
        code: 'options_identical',
        message: 'Question 14 has two identical options',
      },
    ]);
  });

  it.each([
    ['spaces around', 'Linked list', ' Linked list '],
    ['double spaces', 'Linked list', 'Linked  list'],
    ['non-breaking spaces', 'Linked list', 'Linked\u00a0list'],
    ['two ways to write an accent', 'caf\u00e9', 'cafe\u0301'],
  ])('finds options identical despite %s', (_label, first, second) => {
    expect(messages(exam({ ...mcq, options: options(first, second) }))).toEqual([
      'Question 1 has two identical options',
    ]);
  });

  it.each([
    ['String', 'string'],
    ['n', 'N'],
    ['résumé', 'resume'],
    ['2³', '23'],
    ['a.b', 'ab'],
  ])('lets %s and %s be different options', (first, second) => {
    expect(validateExam(exam({ ...mcq, options: options(first, second) }))).toEqual(OK);
  });
});

describe('true/false', () => {
  it('needs an answer, and False is one', () => {
    expect(messages(exam({ ...trueFalse, correct: null }))).toEqual(['Choose the correct answer.']);
    expect(validateExam(exam(trueFalse))).toEqual(OK);
  });
});

describe('fill in the blank', () => {
  const accepting = (...accepted: string[]) => exam({ ...blank, correct: { accepted } });

  it('needs 1 to 10 accepted answers', () => {
    const answers = (count: number) => Array.from({ length: count }, (_, index) => `a${index}`);
    expect(messages(exam({ ...blank, correct: null }))).toEqual([
      'Add at least one accepted answer.',
    ]);
    expect(validateExam(accepting(...answers(1)))).toEqual(OK);
    expect(validateExam(accepting(...answers(10)))).toEqual(OK);
    expect(messages(accepting(...answers(11)))).toEqual(['Use 10 accepted answers or fewer.']);
  });

  it('limits accepted answers to 100 characters', () => {
    expect(validateExam(accepting('a'.repeat(100)))).toEqual(OK);
    expect(messages(accepting('a'.repeat(101), 'b'.repeat(101)))).toEqual([
      'Use 100 characters or fewer for each accepted answer.',
    ]);
  });

  it('refuses an accepted answer that no student could match', () => {
    const message = 'Accepted answers can’t be blank or only ignored punctuation.';
    expect(messages(accepting('log n', ' '))).toEqual([message]);
    expect(validateExam(accepting('!'))).toEqual(OK);
    const ignoring = { ...DEFAULT_MATCH_RULES, ignorePunctuation: true };
    expect(
      messages(exam({ ...blank, correct: { accepted: ['!'] }, matchRules: ignoring })),
    ).toEqual([message]);
  });
});

describe('validateQuestion', () => {
  it('passes a complete question of each type', () => {
    expect(validateQuestion(mcq)).toEqual([]);
    expect(validateQuestion(trueFalse)).toEqual([]);
    expect(validateQuestion(blank)).toEqual([]);
  });

  it('needs no id', () => {
    const { id: _id, ...content } = mcq;

    expect(validateQuestion(content)).toEqual([]);
  });

  it('uses the builder’s messages', () => {
    expect(validateQuestion({ ...mcq, correct: null })).toEqual(['Choose the correct answer.']);
    expect(validateQuestion({ ...trueFalse, correct: null })).toEqual([
      'Choose the correct answer.',
    ]);
    expect(validateQuestion({ ...blank, correct: null })).toEqual([
      'Add at least one accepted answer.',
    ]);
    expect(validateQuestion({ ...mcq, stem: ' ', points: 0, correct: null })).toEqual([
      'Add the question text.',
      'Choose the correct answer.',
      'Points must be a whole number from 1 to 100.',
    ]);
  });

  it('gives the same messages as validateExam for the same question', () => {
    const broken = { ...mcq, stem: '', options: options('A', '', 'A'), correct: null };

    const fromExam = validateExam(exam(broken))
      .issues.filter((issue) => issue.questionId === broken.id)
      .map(({ message }) => message);

    expect(validateQuestion(broken, 1)).toEqual(fromExam);
  });

  it('words identical options without a number when it has none', () => {
    const same = { ...mcq, options: options('Stack', 'Stack') };

    expect(validateQuestion(same)).toEqual(['This question has two identical options']);
    expect(validateQuestion(same, 3)).toEqual(['Question 3 has two identical options']);
  });
});
