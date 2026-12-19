import { describe, expect, it } from 'vitest';
import { MAX_EXAM_TITLE_LENGTH } from '../constants';
import { copyTitle } from './copyTitle';

describe('copyTitle', () => {
  it('adds (copy)', () => {
    expect(copyTitle('Quiz 3')).toBe('Quiz 3 (copy)');
  });

  it('shortens a long title to fit the limit', () => {
    const title = copyTitle('a'.repeat(MAX_EXAM_TITLE_LENGTH));
    expect(title).toBe(`${'a'.repeat(143)} (copy)`);
    expect(title).toHaveLength(MAX_EXAM_TITLE_LENGTH);
  });

  it('leaves no double space where it cut', () => {
    expect(copyTitle(`${'a'.repeat(142)} bcdefgh`)).toBe(`${'a'.repeat(142)} (copy)`);
  });
});
