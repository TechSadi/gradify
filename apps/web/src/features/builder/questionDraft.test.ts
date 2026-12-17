import { draftQuestionSchema, MAX_ACCEPTED_ANSWERS, type QuestionType } from '@gradify/shared';
import { describe, expect, it } from 'vitest';
import {
  addAccepted,
  addOption,
  type BlankQuestion,
  type McqQuestion,
  move,
  newQuestion,
  parsePoints,
  removeAccepted,
  removeOption,
  setOptionText,
  toDraft,
  withoutNul,
} from './questionDraft';

const stored = { id: '0193b3c4-5d6e-7f80-8a9b-00000000000a', source: 'manual' } as const;
const mcq = { ...newQuestion('mcq'), ...stored } as McqQuestion;
const blank = { ...newQuestion('fill_blank'), ...stored } as BlankQuestion;
const accepting = (...accepted: string[]): BlankQuestion => ({ ...blank, correct: { accepted } });
const idsOf = (question: McqQuestion) => question.options.map(({ id }) => id);

describe('newQuestion', () => {
  it.each<QuestionType>(['mcq', 'true_false', 'fill_blank'])('%s can be saved as it is', (type) => {
    const question = newQuestion(type);
    expect(draftQuestionSchema.parse(question)).toEqual(question);
    expect(question.correct).toBeNull();
  });
});

describe('toDraft', () => {
  it.each([NaN, 0, 101, 1.5])('keeps the last valid points instead of %d', (points) => {
    expect(draftQuestionSchema.parse(toDraft({ ...mcq, points }, 4)).points).toBe(4);
  });

  it('leaves out what the API decides', () => {
    expect(toDraft({ ...mcq, points: 3 }, 1)).toEqual({ ...newQuestion('mcq'), points: 3 });
  });
});

describe('parsePoints', () => {
  it.each([
    ['5', 5],
    [' 12 ', 12],
    ['', NaN],
    ['1.5', NaN],
    ['-1', NaN],
    ['1e2', NaN],
  ])('reads %j as %d', (text, points) => {
    expect(parsePoints(text)).toBe(points);
  });
});

describe('options', () => {
  it('go up to six, each with its own id', () => {
    const six = addOption(addOption(mcq));
    expect(idsOf(six)).toEqual(['o1', 'o2', 'o3', 'o4', 'o5', 'o6']);
    expect(addOption(six)).toBe(six);
    expect(idsOf(addOption(removeOption(six, 'o2')))).toEqual(['o1', 'o3', 'o4', 'o5', 'o6', 'o7']);
  });

  it('never repeat an id that has another form', () => {
    const odd: McqQuestion = { ...mcq, options: [{ id: 'imported-a', text: '' }] };
    expect(idsOf(addOption(odd))).toEqual(['imported-a', 'o1']);
  });

  it('change by id', () => {
    expect(setOptionText(mcq, 'o2', 'Stack').options[1]).toEqual({ id: 'o2', text: 'Stack' });
  });

  it('take the correct answer with them only when they were it', () => {
    const answered: McqQuestion = { ...mcq, correct: { optionId: 'o2' } };
    expect(removeOption(answered, 'o1').correct).toEqual({ optionId: 'o2' });
    expect(removeOption(answered, 'o2').correct).toBeNull();
  });
});

describe('accepted answers', () => {
  it('are trimmed and added at the end', () => {
    expect(addAccepted(accepting('log n'), ' logn ')?.correct).toEqual({
      accepted: ['log n', 'logn'],
    });
    expect(addAccepted(blank, '  ')).toBe(blank);
  });

  it('are refused when grading would already accept them', () => {
    expect(addAccepted(accepting('Café'), 'cafe')).toBeNull();
    const strict = accepting('Café');
    strict.matchRules = { ...strict.matchRules, caseSensitive: true, ignoreAccents: false };
    expect(addAccepted(strict, 'cafe')?.correct?.accepted).toEqual(['Café', 'cafe']);
  });

  it('stop at the limit', () => {
    const full = accepting(...Array.from({ length: MAX_ACCEPTED_ANSWERS }, (_, i) => `a${i}`));
    expect(addAccepted(full, 'more')).toBe(full);
  });

  it('are null again after the last one goes', () => {
    expect(removeAccepted(accepting('a', 'b'), 0).correct).toEqual({ accepted: ['b'] });
    expect(removeAccepted(accepting('a'), 0).correct).toBeNull();
  });
});

describe('move and withoutNul', () => {
  it('moves one item', () => {
    expect(move(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(move(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
  });

  it('removes what Postgres can’t store', () => {
    expect(withoutNul('a\0b')).toBe('ab');
  });
});
