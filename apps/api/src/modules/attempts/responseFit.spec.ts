import type { AnswerResponse, PublishedQuestion } from '@gradify/shared';
import { responseFits } from './responseFit';

const base = {
  id: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a51',
  stem: 'Question',
  points: 1,
  matchRules: { caseSensitive: false, ignoreAccents: true, ignorePunctuation: false },
};
const mcq: PublishedQuestion = {
  ...base,
  type: 'mcq',
  options: [
    { id: 'o1', text: 'Stack' },
    { id: 'o2', text: 'Queue' },
  ],
  correct: { optionId: 'o1' },
};
const trueFalse: PublishedQuestion = {
  ...base,
  type: 'true_false',
  options: [true, false],
  correct: { value: true },
};
const blank: PublishedQuestion = {
  ...base,
  type: 'fill_blank',
  options: [],
  correct: { accepted: ['stack'] },
};

const OPTION: AnswerResponse = { optionId: 'o2' };
const VALUE: AnswerResponse = { value: false };
const TEXT: AnswerResponse = { text: 'stack' };

describe('responseFits', () => {
  it('takes an option of the question for multiple choice', () => {
    expect(responseFits(mcq, OPTION)).toBe(true);
    expect(responseFits(mcq, { optionId: 'o3' })).toBe(false);
    expect(responseFits(mcq, VALUE)).toBe(false);
    expect(responseFits(mcq, TEXT)).toBe(false);
  });

  it('takes true or false for true/false', () => {
    expect(responseFits(trueFalse, VALUE)).toBe(true);
    expect(responseFits(trueFalse, { value: true })).toBe(true);
    expect(responseFits(trueFalse, OPTION)).toBe(false);
    expect(responseFits(trueFalse, TEXT)).toBe(false);
  });

  it('takes text for fill in the blank, empty included', () => {
    expect(responseFits(blank, TEXT)).toBe(true);
    expect(responseFits(blank, { text: '' })).toBe(true);
    expect(responseFits(blank, OPTION)).toBe(false);
    expect(responseFits(blank, VALUE)).toBe(false);
  });

  it('does not take an option id that only exists on another question', () => {
    expect(responseFits({ ...mcq, options: [{ id: 'o9', text: 'Other' }] }, OPTION)).toBe(false);
  });
});
