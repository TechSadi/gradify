import {
  type ExamIssueCode,
  type QuestionDTO,
  type QuestionToValidate,
  validateExam,
} from '@gradify/shared';
import { describe, expect, it } from 'vitest';
import { checklistRows } from './checklist';
import { type BlankQuestion, type McqQuestion, newQuestion } from './questionDraft';

const id = (number: number) => `q${number}`;
const mcq = (number: number, changes: Partial<McqQuestion> = {}): QuestionToValidate => ({
  ...(newQuestion('mcq') as McqQuestion),
  id: id(number),
  stem: 'Which is LIFO?',
  options: [
    { id: 'o1', text: 'Queue' },
    { id: 'o2', text: 'Stack' },
  ],
  correct: { optionId: 'o2' },
  ...changes,
});
const blank = (accepted: string[], changes: Partial<BlankQuestion> = {}): QuestionToValidate => ({
  ...(newQuestion('fill_blank') as BlankQuestion),
  id: id(1),
  stem: 'O(_____)',
  correct: { accepted },
  ...changes,
});

interface Changes {
  title?: string;
  timeLimitSec?: number;
}
const exam = (questions: QuestionToValidate[], changes: Changes = {}) => ({
  title: 'Quiz',
  timeLimitSec: 900,
  questions,
  ...changes,
});
const rowsOf = (value: ReturnType<typeof exam>, source: QuestionDTO['source'] = 'manual') =>
  checklistRows(validateExam(value).issues, {
    questionCount: value.questions.length,
    hasImported: source === 'import',
  });
const texts = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: `o${index + 1}`, text: `Option ${index}` }));

describe('checklistRows', () => {
  it('is all ticks for a valid exam', () => {
    expect(rowsOf(exam([mcq(1)]))).toEqual([
      { ok: true, text: 'Every question has text' },
      { ok: true, text: 'Every question has a correct answer' },
      { ok: true, text: 'Time limit and mode set' },
    ]);
  });

  it('mentions imported questions when there are some', () => {
    expect(rowsOf(exam([mcq(1)]), 'import')).toContainEqual({
      ok: true,
      text: 'Imported questions reviewed',
    });
  });

  it('counts questions, as the mockup does', () => {
    expect(rowsOf(exam([mcq(1, { correct: null }), mcq(2, { correct: null })]))).toContainEqual({
      ok: false,
      text: '2 questions need an answer key',
    });
  });

  const cases: Record<ExamIssueCode, [ReturnType<typeof exam>, string]> = {
    title_missing: [exam([mcq(1)], { title: ' ' }), 'Add an exam title.'],
    time_limit_invalid: [
      exam([mcq(1)], { timeLimitSec: 0 }),
      'Set a time limit between 1 minute and 8 hours.',
    ],
    questions_missing: [exam([]), 'Add at least one question.'],
    too_many_questions: [
      exam(Array.from({ length: 201 }, (_, index) => mcq(index))),
      'Use 200 questions or fewer.',
    ],
    stem_missing: [exam([mcq(1, { stem: ' ' })]), '1 question needs text'],
    points_invalid: [exam([mcq(1, { points: NaN })]), '1 question needs points from 1 to 100'],
    too_few_options: [
      exam([mcq(1, { options: [{ id: 'o2', text: 'Stack' }] })]),
      '1 question needs at least 2 options',
    ],
    too_many_options: [exam([mcq(1, { options: texts(7) })]), '1 question has more than 6 options'],
    option_empty: [
      exam([mcq(1, { options: [{ id: 'o1', text: '' }, ...texts(3).slice(1)] })]),
      '1 question has an empty option',
    ],
    options_identical: [
      exam([
        mcq(1),
        mcq(2, {
          options: [
            { id: 'o1', text: 'Stack' },
            { id: 'o2', text: 'Stack' },
          ],
        }),
      ]),
      'Question 2 has two identical options',
    ],
    correct_missing: [exam([mcq(1, { correct: null })]), '1 question needs an answer key'],
    accepted_missing: [exam([blank([])]), '1 question needs an answer key'],
    too_many_accepted: [
      exam([blank(Array.from({ length: 11 }, (_, index) => `a${index}`))]),
      '1 question has an accepted answer to fix',
    ],
    accepted_too_long: [
      exam([blank(['x'.repeat(101)])]),
      '1 question has an accepted answer to fix',
    ],
    accepted_empty: [
      exam([
        blank(['!'], {
          matchRules: { caseSensitive: false, ignoreAccents: true, ignorePunctuation: true },
        }),
      ]),
      '1 question has an accepted answer to fix',
    ],
  };

  it.each(Object.entries(cases))('flags %s', (code, [value, text]) => {
    expect(validateExam(value).issues.map((issue) => issue.code)).toContain(code);
    const failed = rowsOf(value).filter(({ ok }) => !ok);
    expect(failed).toEqual([{ ok: false, text }]);
  });
});
