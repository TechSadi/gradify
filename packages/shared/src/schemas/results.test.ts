import { describe, expect, it } from 'vitest';
import {
  RESULTS_DISTRIBUTION_BINS,
  RESULTS_QUESTION_TITLE_LENGTH,
  sessionResultsSchema,
} from './results';

const results = {
  session: {
    id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
    examTitle: 'Data Structures — Quiz 3',
    mode: 'live',
    state: 'ended',
    versionNo: 2,
    endedAt: '2026-12-20T10:30:00.000Z',
  },
  summary: {
    submitted: 38,
    participants: 38,
    averagePercent: 71,
    medianPercent: 73,
    highestPercent: 100,
    averageDurationSec: 789,
  },
  distribution: [0, 1, 2, 0, 0, 1, 11, 6, 14, 3],
  questions: [
    {
      questionId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c',
      position: 1,
      title: 'What is the time complexity of binary search?',
      percentCorrect: 84,
    },
  ],
  computedAt: '2026-12-20T10:31:00.000Z',
};

describe('sessionResultsSchema', () => {
  it('accepts the results of a session', () => {
    expect(sessionResultsSchema.parse(results)).toEqual(results);
  });

  it('has ten distribution bins', () => {
    expect(RESULTS_DISTRIBUTION_BINS).toBe(10);
    expect(sessionResultsSchema.safeParse({ ...results, distribution: [1, 2, 3] }).success).toBe(
      false,
    );
  });

  it('has no percentages before anyone submits, and the session may still run', () => {
    const empty = {
      ...results,
      session: { ...results.session, state: 'running', endedAt: null },
      summary: {
        submitted: 0,
        participants: 4,
        averagePercent: null,
        medianPercent: null,
        highestPercent: null,
        averageDurationSec: null,
      },
      distribution: Array.from({ length: 10 }, () => 0),
      questions: [{ ...results.questions[0], percentCorrect: null }],
    };
    expect(sessionResultsSchema.parse(empty)).toEqual(empty);
  });

  it('keeps percentages between 0 and 100', () => {
    const over = { ...results, summary: { ...results.summary, highestPercent: 101 } };
    expect(sessionResultsSchema.safeParse(over).success).toBe(false);
    const fraction = { ...results, summary: { ...results.summary, averagePercent: 70.5 } };
    expect(sessionResultsSchema.safeParse(fraction).success).toBe(false);
  });

  it('limits the question title', () => {
    const long = 'x'.repeat(RESULTS_QUESTION_TITLE_LENGTH + 1);
    const withLong = { ...results, questions: [{ ...results.questions[0], title: long }] };
    expect(sessionResultsSchema.safeParse(withLong).success).toBe(false);
  });

  it('refuses answers or anything else that could leak', () => {
    const leaks = [
      { ...results, answers: [] },
      { ...results, session: { ...results.session, ownerId: 'x' } },
      { ...results, summary: { ...results.summary, scores: [1] } },
      { ...results, questions: [{ ...results.questions[0], correct: { optionId: 'a' } }] },
      { ...results, questions: [{ ...results.questions[0], explanation: 'because' }] },
    ];
    for (const leak of leaks) expect(sessionResultsSchema.safeParse(leak).success).toBe(false);
  });
});
