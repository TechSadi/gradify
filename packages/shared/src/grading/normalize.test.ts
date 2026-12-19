import { describe, expect, it } from 'vitest';
import { DEFAULT_MATCH_RULES } from '../schemas/question';
import { normalize } from './normalize';

const rules = (changes: Partial<typeof DEFAULT_MATCH_RULES> = {}) => ({
  ...DEFAULT_MATCH_RULES,
  ...changes,
});

describe('normalize', () => {
  it.each([
    ['trims', '  stack  ', 'stack'],
    ['collapses spaces, tabs and new lines', 'log \t\n  n', 'log n'],
    ['treats a non-breaking space as a space', 'log\u00a0n', 'log n'],
    ['ignores case', 'O(Log N)', 'o(log n)'],
    ['ignores accents', 'Élève', 'eleve'],
    ['ignores accents typed as separate characters', 'e\u0301le\u0300ve', 'eleve'],
    ['keeps punctuation', 'e.g. this!', 'e.g. this!'],
    ['folds full-width characters', 'ＳＱＬ１', 'sql1'],
    ['folds ligatures', 'ﬁle', 'file'],
    ['returns nothing for only spaces', ' \u00a0\t', ''],
  ])('by default %s', (_label, text, expected) => {
    expect(normalize(text, rules())).toBe(expected);
  });

  it('keeps case when it matters', () => {
    expect(normalize(' String ', rules({ caseSensitive: true }))).toBe('String');
  });

  it('still ignores accents when case matters', () => {
    expect(normalize('Élève', rules({ caseSensitive: true }))).toBe('Eleve');
  });

  describe('when accents matter', () => {
    const strict = rules({ ignoreAccents: false });

    it('keeps them', () => {
      expect(normalize('Élève', strict)).toBe('élève');
    });

    it('matches both ways of writing the same accent', () => {
      expect(normalize('e\u0301', strict)).toBe(normalize('\u00e9', strict));
    });
  });

  describe('when punctuation is ignored', () => {
    const loose = rules({ ignorePunctuation: true });

    it.each(Array.from(`.,;:!?'"()`))('removes %s', (mark) => {
      expect(normalize(`a${mark}b`, loose)).toBe('ab');
    });

    it.each(['-', '+', '/', '*', '=', '<', '%', '_', '#'])('keeps %s', (mark) => {
      expect(normalize(`a${mark}b`, loose)).toBe(`a${mark}b`);
    });

    it('leaves no stray spaces behind', () => {
      expect(normalize(' ( a , b ) ', loose)).toBe('a b');
    });

    it('also removes full-width marks and the ellipsis character', () => {
      expect(normalize('yes！…', loose)).toBe('yes');
    });

    it('can leave nothing', () => {
      expect(normalize('?!', loose)).toBe('');
    });
  });

  it.each([
    ['’', "'"],
    ['‘', "'"],
    ['“', '"'],
    ['”', '"'],
  ])('reads the curly quote %s as %s, whatever the rules', (curly, straight) => {
    for (const ignorePunctuation of [true, false]) {
      const options = rules({ ignorePunctuation, caseSensitive: true, ignoreAccents: false });
      expect(normalize(`don${curly}t`, options)).toBe(normalize(`don${straight}t`, options));
    }
  });

  it.each([
    ['10⁵', '105'],
    ['x²', 'x2'],
    ['2³', '23'],
    ['10⁻¹', '10-1'],
    ['H₂O', 'H2O'],
    ['xⁿ', 'xn'],
  ])('keeps %s different from %s', (raised, plain) => {
    expect(normalize(raised, rules())).not.toBe(normalize(plain, rules()));
    expect(normalize(raised, rules())).toBe(raised.toLowerCase());
  });

  it('gives the same result when applied twice', () => {
    for (const text of ['  É “x²” ', 'İstanbul', 'ＡＢ ( ﬁ )', 'ΟΔΟΣ']) {
      const once = normalize(text, rules());
      expect(normalize(once, rules())).toBe(once);
    }
  });
});
