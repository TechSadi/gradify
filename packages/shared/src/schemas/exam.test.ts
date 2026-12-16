import { describe, expect, it } from 'vitest';
import { createExamSchema, examSnapshotSchema, updateExamSchema } from './exam';
import { DEFAULT_MATCH_RULES } from './question';

const exam = {
  title: 'Data Structures — Quiz 3',
  course: 'CS 201',
  instructions: 'Answer all questions. Calculators are not allowed.',
  timeLimitSec: 900,
};

const question = {
  id: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b',
  type: 'true_false',
  stem: 'A tree has no cycles.',
  options: [true, false],
  correct: { value: true },
  matchRules: DEFAULT_MATCH_RULES,
  points: 1,
};

describe('createExamSchema', () => {
  it('accepts the fields of the create screen', () => {
    expect(createExamSchema.parse(exam)).toEqual(exam);
  });

  it('needs only a title and a time limit', () => {
    const minimal = { title: 'Quiz', timeLimitSec: 60 };
    expect(createExamSchema.parse(minimal)).toEqual(minimal);
  });

  it('trims text and clears optional text that is empty', () => {
    const parsed = createExamSchema.parse({
      ...exam,
      title: ' Quiz ',
      course: '',
      instructions: ' ',
    });
    expect(parsed).toMatchObject({ title: 'Quiz', course: null, instructions: null });
  });

  it('asks for a title', () => {
    const result = createExamSchema.safeParse({ ...exam, title: '  ' });
    expect(result.error?.issues[0]?.message).toBe('Add an exam title.');
  });

  it.each([60, 28_800])('accepts a time limit of %i s', (timeLimitSec) => {
    expect(createExamSchema.safeParse({ ...exam, timeLimitSec }).success).toBe(true);
  });

  it.each([59, 28_801, 90.5, '900', null])('refuses a time limit of %j', (timeLimitSec) => {
    const result = createExamSchema.safeParse({ ...exam, timeLimitSec });
    expect(result.error?.issues[0]?.message).toBe('Set a time limit between 1 minute and 8 hours.');
  });

  it.each([
    ['a long title', { title: 'a'.repeat(151) }],
    ['a long course', { course: 'a'.repeat(101) }],
    ['long instructions', { instructions: 'a'.repeat(2_001) }],
    ['an unknown key', { ownerId: question.id }],
  ])('refuses %s', (_label, changes) => {
    expect(createExamSchema.safeParse({ ...exam, ...changes }).success).toBe(false);
  });
});

describe('updateExamSchema', () => {
  it('accepts any one field and adds nothing', () => {
    expect(updateExamSchema.parse({ timeLimitSec: 600 })).toEqual({ timeLimitSec: 600 });
    expect(updateExamSchema.parse({ course: '' })).toEqual({ course: null });
  });

  it.each([{}, { title: '' }, { status: 'published' }])('refuses %j', (changes) => {
    expect(updateExamSchema.safeParse(changes).success).toBe(false);
  });
});

describe('examSnapshotSchema', () => {
  const snapshot = {
    title: exam.title,
    instructions: null,
    timeLimitSec: 900,
    questions: [question],
  };
  const isSnapshot = (value: unknown) => examSnapshotSchema.safeParse(value).success;

  it('accepts a published version', () => {
    expect(examSnapshotSchema.parse(snapshot)).toEqual(snapshot);
  });

  it.each([
    ['no questions', { questions: [] }],
    ['a question without an answer', { questions: [{ ...question, correct: null }] }],
    ['the same question twice', { questions: [question, question] }],
    ['an empty title', { title: '' }],
    ['an unknown key', { course: 'CS 201' }],
  ])('refuses %s', (_label, changes) => {
    expect(isSnapshot({ ...snapshot, ...changes })).toBe(false);
  });

  it('holds up to 200 questions', () => {
    const questions = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        ...question,
        id: `0193b3c4-5d6e-7f80-8a9b-${String(index).padStart(12, '0')}`,
      }));
    expect(isSnapshot({ ...snapshot, questions: questions(200) })).toBe(true);
    expect(isSnapshot({ ...snapshot, questions: questions(201) })).toBe(false);
  });
});
