import { describe, expect, it } from 'vitest';
import type { AnswerResponse } from '../events';
import { DEFAULT_MATCH_RULES } from '../schemas/question';
import type { PublishedQuestion } from '../schemas/question';
import { gradeAttempt, gradeQuestion, percentOf } from './grade';

const mcq = {
  id: 'mcq',
  type: 'mcq',
  stem: 'Which is last in, first out?',
  options: [
    { id: 'o1', text: 'Queue' },
    { id: 'o2', text: 'Stack' },
  ],
  correct: { optionId: 'o2' },
  matchRules: DEFAULT_MATCH_RULES,
  points: 2,
} satisfies PublishedQuestion;

const trueFalse = {
  id: 'tf',
  type: 'true_false',
  stem: 'A tree has no cycles.',
  options: [true, false],
  correct: { value: false },
  matchRules: DEFAULT_MATCH_RULES,
  points: 1,
} satisfies PublishedQuestion;

const blank = {
  id: 'blank',
  type: 'fill_blank',
  stem: 'Binary search is O(_____).',
  options: [],
  correct: { accepted: ['log n', 'logn'] },
  matchRules: DEFAULT_MATCH_RULES,
  points: 3,
} satisfies PublishedQuestion;

const right = (question: PublishedQuestion) => ({
  questionId: question.id,
  isCorrect: true,
  pointsAwarded: question.points,
});
const wrong = (question: PublishedQuestion) => ({
  questionId: question.id,
  isCorrect: false,
  pointsAwarded: 0,
});

describe('gradeQuestion', () => {
  it('marks multiple choice by option id', () => {
    expect(gradeQuestion(mcq, { optionId: 'o2' })).toEqual(right(mcq));
    expect(gradeQuestion(mcq, { optionId: 'o1' })).toEqual(wrong(mcq));
    expect(gradeQuestion(mcq, { optionId: 'o9' })).toEqual(wrong(mcq));
  });

  it('marks true/false, also when False is correct', () => {
    expect(gradeQuestion(trueFalse, { value: false })).toEqual(right(trueFalse));
    expect(gradeQuestion(trueFalse, { value: true })).toEqual(wrong(trueFalse));
    const isTrue = { ...trueFalse, correct: { value: true } };
    expect(gradeQuestion(isTrue, { value: true })).toEqual(right(isTrue));
  });

  it.each(['log n', 'LOGN', '  Log   N '])('accepts %j in the blank', (text) => {
    expect(gradeQuestion(blank, { text })).toEqual(right(blank));
  });

  it.each(['n', 'log', 'log n.', ''])('refuses %j in the blank', (text) => {
    expect(gradeQuestion(blank, { text })).toEqual(wrong(blank));
  });

  it("uses the question's own rules", () => {
    const strict = {
      ...blank,
      correct: { accepted: ['Été'] },
      matchRules: { caseSensitive: true, ignoreAccents: false, ignorePunctuation: true },
    };
    expect(gradeQuestion(strict, { text: 'Été!' }).isCorrect).toBe(true);
    expect(gradeQuestion(strict, { text: 'été' }).isCorrect).toBe(false);
    expect(gradeQuestion(strict, { text: 'Ete' }).isCorrect).toBe(false);
  });

  it('never accepts an answer that is empty once normalized', () => {
    const marks = {
      ...blank,
      correct: { accepted: ['!'] },
      matchRules: { ...DEFAULT_MATCH_RULES, ignorePunctuation: true },
    };
    expect(gradeQuestion(marks, { text: '?' }).isCorrect).toBe(false);
    expect(gradeQuestion(marks, { text: '' }).isCorrect).toBe(false);
  });

  it.each([mcq, trueFalse, blank])('gives 0 for no answer to $type', (question) => {
    expect(gradeQuestion(question, undefined)).toEqual(wrong(question));
  });

  it.each<[PublishedQuestion, AnswerResponse]>([
    [mcq, { text: 'o2' }],
    [mcq, { value: true }],
    [trueFalse, { text: 'false' }],
    [trueFalse, { optionId: 'false' }],
    [blank, { optionId: 'log n' }],
    [blank, { value: true }],
  ])('gives 0 for an answer of another type (%#)', (question, response) => {
    expect(gradeQuestion(question, response)).toEqual(wrong(question));
  });
});

describe('gradeAttempt', () => {
  const questions = [mcq, trueFalse, blank];

  it('adds up the points and keeps the order of the questions', () => {
    const responses = new Map<string, AnswerResponse>([
      ['blank', { text: 'log n' }],
      ['mcq', { optionId: 'o2' }],
      ['tf', { value: true }],
    ]);
    expect(gradeAttempt(questions, responses)).toEqual({
      score: 5,
      maxScore: 6,
      percent: 83,
      questions: [right(mcq), wrong(trueFalse), right(blank)],
    });
  });

  it('counts unanswered questions in the maximum', () => {
    expect(gradeAttempt(questions, new Map())).toMatchObject({
      score: 0,
      maxScore: 6,
      percent: 0,
    });
  });

  it('ignores answers to questions that are not in the version', () => {
    const responses = new Map<string, AnswerResponse>([['other', { optionId: 'o2' }]]);
    const grade = gradeAttempt(questions, responses);
    expect(grade.score).toBe(0);
    expect(grade.questions).toHaveLength(3);
  });

  it.each([
    [12, 15, 80],
    [1, 3, 33],
    [2, 3, 67],
    [1, 8, 13],
    // 57 / 200 * 100 is 28.499999999999996 in floating point.
    [57, 200, 29],
    [5, 5, 100],
  ])('rounds %i / %i to %i%%', (score, maxScore, percent) => {
    const onePoint = Array.from({ length: maxScore }, (_, index) => ({
      ...trueFalse,
      id: `q${index}`,
    }));
    const responses = new Map(onePoint.slice(0, score).map(({ id }) => [id, { value: false }]));
    expect(gradeAttempt(onePoint, responses)).toMatchObject({ score, maxScore, percent });
  });

  it('gives 0% when there is nothing to score', () => {
    expect(gradeAttempt([], new Map())).toEqual({
      score: 0,
      maxScore: 0,
      percent: 0,
      questions: [],
    });
  });
});

describe('percentOf', () => {
  it('rounds like gradeAttempt, also for stored fractional scores', () => {
    expect(percentOf(12, 15)).toBe(80);
    expect(percentOf(57, 200)).toBe(29);
    expect(percentOf(1.5, 2)).toBe(75);
    expect(percentOf(0, 0)).toBe(0);
  });
});
