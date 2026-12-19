import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MATCH_RULES,
  draftQuestionSchema,
  publishedQuestionSchema,
  questionOrderSchema,
  questionSchema,
} from './question';

const ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b';
const option = (n: number, text = `Option ${n}`) => ({ id: `o${n}`, text });
const common = { matchRules: DEFAULT_MATCH_RULES, points: 1, explanation: null };

const mcq = {
  ...common,
  type: 'mcq',
  stem: 'Which is last in, first out?',
  options: [option(1), option(2)],
  correct: { optionId: 'o2' },
};
const trueFalse = {
  ...common,
  type: 'true_false',
  stem: 'A tree has no cycles.',
  options: [true, false],
  correct: { value: true },
};
const blank = {
  ...common,
  type: 'fill_blank',
  stem: 'Binary search is O(_____).',
  options: [],
  correct: { accepted: ['log n', 'logn'] },
};

const published = ({ explanation: _, ...question }: typeof common & Record<string, unknown>) => ({
  ...question,
  id: ID,
});

const isDraft = (value: unknown) => draftQuestionSchema.safeParse(value).success;
const isPublished = (value: unknown) => publishedQuestionSchema.safeParse(value).success;

describe('draftQuestionSchema', () => {
  it.each([mcq, trueFalse, blank])('accepts a complete $type question', (question) => {
    expect(draftQuestionSchema.parse(question)).toEqual(question);
  });

  it.each([
    { type: 'mcq', stem: '', options: [], correct: null },
    { type: 'mcq', stem: '', options: [option(1, '')], correct: null },
    { type: 'true_false', stem: '', correct: null },
    { type: 'fill_blank', stem: '', correct: null },
    { type: 'fill_blank', stem: '', correct: { accepted: [] } },
  ])('accepts an unfinished question (%#)', (question) => {
    expect(isDraft({ ...question, points: 1 })).toBe(true);
  });

  it('fills in what the builder may leave out', () => {
    const { matchRules, explanation, options } = draftQuestionSchema.parse({
      type: 'true_false',
      stem: 'x',
      correct: null,
      points: 1,
    });
    expect(matchRules).toEqual({
      caseSensitive: false,
      ignoreAccents: true,
      ignorePunctuation: false,
    });
    expect(explanation).toBeNull();
    expect(options).toEqual([true, false]);
  });

  it('trims text and turns an empty explanation into null', () => {
    expect(
      draftQuestionSchema.parse({
        ...mcq,
        stem: '  Why? ',
        options: [option(1, ' Stack ')],
        explanation: '  ',
      }),
    ).toMatchObject({ stem: 'Why?', options: [{ text: 'Stack' }], explanation: null });
  });

  it.each([
    ['another type', { ...mcq, type: 'essay' }],
    ['an unknown key', { ...mcq, ownerId: ID }],
    ['a long stem', { ...mcq, stem: 'a'.repeat(2_001) }],
    ['a long option', { ...mcq, options: [option(1, 'a'.repeat(501))] }],
    ['a long explanation', { ...mcq, explanation: 'a'.repeat(2_001) }],
    ['7 options', { ...mcq, options: [1, 2, 3, 4, 5, 6, 7].map((n) => option(n)) }],
    ['the same option id twice', { ...mcq, options: [option(1), option(1, 'Other')] }],
    ['a NUL character', { ...mcq, stem: 'a\0b' }],
    ['a NUL character in an option id', { ...mcq, correct: { optionId: 'o\0' } }],
    ['an empty option id', { ...mcq, options: [{ id: '', text: 'x' }] }],
    ['11 accepted answers', { ...blank, correct: { accepted: Array(11).fill('x') } }],
    ['a long accepted answer', { ...blank, correct: { accepted: ['a'.repeat(101)] } }],
    ['0 points', { ...mcq, points: 0 }],
    ['101 points', { ...mcq, points: 101 }],
    ['half points', { ...mcq, points: 1.5 }],
    ["another type's answer", { ...mcq, correct: { value: true } }],
    ['two correct options', { ...mcq, correct: { optionId: ['o1', 'o2'] } }],
    ['False before True', { ...trueFalse, options: [false, true] }],
    ['options on a blank', { ...blank, options: [option(1)] }],
    ['an unknown rule', { ...blank, matchRules: { ...DEFAULT_MATCH_RULES, fuzzy: true } }],
  ])('refuses %s', (_label, question) => {
    expect(isDraft(question)).toBe(false);
  });
});

describe('publishedQuestionSchema', () => {
  it.each([mcq, trueFalse, blank])('accepts a complete $type question', (question) => {
    expect(publishedQuestionSchema.parse(published(question))).toEqual(published(question));
  });

  it.each([
    ['no answer', { ...mcq, correct: null }],
    ['no true/false answer', { ...trueFalse, correct: null }],
    ['an answer that is not an option', { ...mcq, correct: { optionId: 'o9' } }],
    ['one option', { ...mcq, options: [option(2)] }],
    ['an empty option', { ...mcq, options: [option(1, ' '), option(2)] }],
    ['no accepted answer', { ...blank, correct: { accepted: [] } }],
    ['an empty accepted answer', { ...blank, correct: { accepted: [' '] } }],
    ['an empty stem', { ...mcq, stem: ' ' }],
  ])('refuses %s', (_label, question) => {
    expect(isPublished(published(question))).toBe(false);
  });

  it('refuses an explanation, which is not part of a version', () => {
    expect(isPublished({ ...published(mcq), explanation: 'Because.' })).toBe(false);
  });
});

describe('questionSchema', () => {
  it.each([mcq, trueFalse, blank])('describes a stored $type question', (question) => {
    const stored = { ...question, id: ID, source: 'import' };
    expect(questionSchema.parse(stored)).toEqual(stored);
  });

  it('may be unfinished, but refuses private columns', () => {
    const stored = { ...mcq, correct: null, id: ID, source: 'manual' };
    expect(questionSchema.safeParse(stored).success).toBe(true);
    expect(questionSchema.safeParse({ ...stored, examId: ID }).success).toBe(false);
  });
});

describe('questionOrderSchema', () => {
  const ids = (count: number) =>
    Array.from(
      { length: count },
      (_, index) => `0193b3c4-5d6e-7f80-8a9b-${String(index).padStart(12, '0')}`,
    );
  const isOrder = (questionIds: unknown) => questionOrderSchema.safeParse({ questionIds }).success;

  it('takes up to 200 question ids', () => {
    expect(isOrder(ids(200))).toBe(true);
    expect(isOrder(ids(201))).toBe(false);
  });

  it.each([
    ['an empty list', []],
    ['the same id twice', [ID, ID]],
    ['something that is not an id', ['o1']],
  ])('refuses %s', (_label, questionIds) => {
    expect(isOrder(questionIds)).toBe(false);
  });
});
