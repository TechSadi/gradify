import { describe, expect, it } from 'vitest';
import { CLOSED, RUNNING_EMPTY } from './resultsFixtures';
import {
  binRange,
  formatDuration,
  formatPercent,
  hardestQuestions,
  isUnderWay,
  subtitleOf,
} from './format';

describe('formatDuration', () => {
  it.each([
    [708, '11:48'],
    [789, '13:09'],
    [0, '0:00'],
    [59.6, '1:00'],
    [4_500, '75:00'],
  ])('%s seconds is %s', (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });

  it('shows a dash when nobody has a time yet', () => {
    expect(formatDuration(null)).toBe('—');
  });
});

describe('formatPercent', () => {
  it('adds the percent sign, or shows a dash', () => {
    expect(formatPercent(71)).toBe('71%');
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(null)).toBe('—');
  });
});

describe('binRange', () => {
  it('names the ten bins with an en dash, the last one up to 100', () => {
    expect(Array.from({ length: 10 }, (_, i) => binRange(i))).toEqual([
      '0–9',
      '10–19',
      '20–29',
      '30–39',
      '40–49',
      '50–59',
      '60–69',
      '70–79',
      '80–89',
      '90–100',
    ]);
  });
});

describe('subtitleOf', () => {
  const now = new Date(2026, 11, 23, 12);

  it('says how and when a closed session ended, and the version', () => {
    const endedAt = new Date(2026, 11, 2, 15, 20).toISOString();
    expect(subtitleOf({ ...CLOSED.session, endedAt }, now)).toBe(
      'Live classroom · closed 2 Dec, 15:20 · version 3',
    );
  });

  it('adds the year when the session ended in another one', () => {
    const endedAt = new Date(2025, 4, 9, 8, 5).toISOString();
    expect(subtitleOf({ ...CLOSED.session, mode: 'scheduled', endedAt }, now)).toBe(
      'Scheduled · closed 9 May 2025, 08:05 · version 3',
    );
  });

  it('leaves out the closing time while the session runs', () => {
    expect(subtitleOf(RUNNING_EMPTY.session, now)).toBe('Live classroom · version 3');
  });
});

describe('isUnderWay', () => {
  it('is true for every state but ended', () => {
    expect(isUnderWay(CLOSED.session)).toBe(false);
    for (const state of ['lobby', 'running', 'paused', 'scheduled', 'open'] as const) {
      expect(isUnderWay({ ...CLOSED.session, state })).toBe(true);
    }
  });
});

describe('hardestQuestions', () => {
  it('picks the four with the lowest share correct, lowest first', () => {
    expect(hardestQuestions(CLOSED.questions).map((q) => q.position)).toEqual([9, 4, 12, 7]);
  });

  it('ignores questions nobody has answered yet', () => {
    const questions = [
      { ...CLOSED.questions[0]!, percentCorrect: null },
      { ...CLOSED.questions[1]!, percentCorrect: 20 },
    ];
    expect(hardestQuestions(questions).map((q) => q.position)).toEqual([2]);
  });

  it('keeps the exam order between questions with the same share', () => {
    const questions = [12, 3, 7].map((position) => ({
      ...CLOSED.questions[0]!,
      position,
      percentCorrect: 50,
    }));
    expect(hardestQuestions(questions).map((q) => q.position)).toEqual([3, 7, 12]);
  });
});
