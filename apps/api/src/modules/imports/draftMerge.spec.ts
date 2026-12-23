import type { ImportDraft } from '@gradify/shared';
import { mergeIncoming, normalizeStem } from './draftMerge';

const draft = (position: number, page: number, stem: string): ImportDraft => ({
  position,
  page,
  bbox: null,
  rawText: stem,
  proposedType: 'true_false',
  stem,
  options: [true, false],
  proposedCorrect: null,
  confidence: 0.7,
  flags: ['no_answer'],
});

describe('normalizeStem', () => {
  it('ignores case, outer spaces and runs of whitespace', () => {
    expect(normalizeStem('  Water\n is   WET. ')).toBe('water is wet.');
  });
});

describe('mergeIncoming', () => {
  it('takes every draft as it is when nothing was kept', () => {
    const incoming = [draft(1, 1, 'A'), draft(2, 1, 'B')];

    expect(mergeIncoming([], incoming)).toEqual(incoming);
  });

  it('skips drafts a kept one already holds, on the same page only', () => {
    const merged = mergeIncoming(
      [{ page: 1, position: 2, stem: 'Water  is wet.' }],
      [draft(1, 1, 'water is wet.'), draft(2, 1, 'Fire is hot.'), draft(3, 2, 'Water is wet.')],
    );

    expect(merged.map(({ stem, page }) => [stem, page])).toEqual([
      ['Fire is hot.', 1],
      ['Water is wet.', 2],
    ]);
  });

  it('numbers new drafts after the kept ones, keeping the worker’s order', () => {
    const merged = mergeIncoming(
      [
        { page: 1, position: 1, stem: 'A' },
        { page: 2, position: 5, stem: 'E' },
      ],
      [draft(2, 1, 'B'), draft(3, 1, 'C'), draft(6, 2, 'F')],
    );

    expect(merged.map(({ position }) => position)).toEqual([7, 8, 11]);
  });
});
