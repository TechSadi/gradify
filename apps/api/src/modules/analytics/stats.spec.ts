import { RESULTS_QUESTION_TITLE_LENGTH } from '@gradify/shared';
import {
  buildStats,
  binOf,
  distributionOf,
  percentCorrectOf,
  questionTitle,
  type ScoredAttempt,
  summarize,
  toHundredths,
} from './stats';

/** An attempt out of `max` points (hundredths are worked out here). */
const scored = (score: number, max = 15, durationSec: number | null = 600): ScoredAttempt => ({
  score: toHundredths(score),
  maxScore: toHundredths(max),
  durationSec,
});

describe('toHundredths', () => {
  it('turns two-decimal values into exact whole hundredths', () => {
    expect(toHundredths(15)).toBe(1500);
    expect(toHundredths('9.5')).toBe(950);
    expect(toHundredths('0.29')).toBe(29);
    expect(toHundredths({ toString: () => '12.75' })).toBe(1275);
    expect(toHundredths('99999.99')).toBe(9_999_999);
  });
});

describe('summarize', () => {
  it('is all null without submissions', () => {
    expect(summarize([])).toEqual({
      averagePercent: null,
      medianPercent: null,
      highestPercent: null,
      averageDurationSec: null,
    });
  });

  it('takes the middle score of an odd count', () => {
    const summary = summarize([scored(3), scored(15), scored(9)]);
    // 20%, 60%, 100%.
    expect(summary.medianPercent).toBe(60);
    expect(summary.averagePercent).toBe(60);
    expect(summary.highestPercent).toBe(100);
  });

  it('averages the two middle scores of an even count', () => {
    // 60% and 66.67%: the median is 63.33%, rounded to 63.
    const summary = summarize([scored(9), scored(10), scored(1), scored(15)]);
    expect(summary.medianPercent).toBe(63);
  });

  it('rounds the exact percentages, not percentages already rounded', () => {
    // 1/3 = 33.33% and 2/3 = 66.67%: the mean is exactly 50.
    expect(summarize([scored(1, 3), scored(2, 3)]).averagePercent).toBe(50);
    // 1/8 = 12.5% rounds up to 13.
    expect(summarize([scored(1, 8)]).highestPercent).toBe(13);
  });

  it('works with decimal scores and different maximums', () => {
    // 9.5/10 = 95%, 7.25/10 = 72.5%, 3/4 = 75%.
    const summary = summarize([scored(9.5, 10), scored(7.25, 10), scored(3, 4)]);
    expect(summary.highestPercent).toBe(95);
    expect(summary.medianPercent).toBe(75);
    expect(summary.averagePercent).toBe(81);
  });

  it('averages the time of the attempts that have one', () => {
    const summary = summarize([scored(5, 15, 600), scored(5, 15, 901), scored(5, 15, null)]);
    expect(summary.averageDurationSec).toBe(751);
    expect(summarize([scored(5, 15, null)]).averageDurationSec).toBeNull();
  });
});

describe('binOf', () => {
  it.each([
    [0, 15, 0],
    [1, 15, 0],
    [1.5, 15, 1],
    [9, 15, 6],
    [6, 10, 6],
    [5.99, 10, 5],
    [8.99, 10, 8],
    [9, 10, 9],
    [13.5, 15, 9],
    [14, 15, 9],
    [15, 15, 9],
  ])('%s of %s goes in bin %s', (score, max, bin) => {
    expect(binOf(scored(score, max))).toBe(bin);
  });

  it('puts a score of nothing out of nothing in the first bin', () => {
    expect(binOf({ score: 0, maxScore: 0, durationSec: null })).toBe(0);
  });
});

describe('distributionOf', () => {
  it('has ten empty bins without submissions', () => {
    expect(distributionOf([])).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('counts the attempts of each bin', () => {
    const attempts = [scored(0), scored(9), scored(9.5), scored(15), scored(14)];
    expect(distributionOf(attempts)).toEqual([1, 0, 0, 0, 0, 0, 2, 0, 0, 2]);
  });
});

describe('percentCorrectOf', () => {
  it('is the share of submitted attempts, rounded', () => {
    expect(percentCorrectOf(2, 3)).toBe(67);
    expect(percentCorrectOf(0, 5)).toBe(0);
    expect(percentCorrectOf(38, 38)).toBe(100);
  });

  it('is null without submissions', () => {
    expect(percentCorrectOf(0, 0)).toBeNull();
  });
});

describe('questionTitle', () => {
  it('is the prompt on one line', () => {
    expect(questionTitle('  Which  structure\n is\tLIFO? ')).toBe('Which structure is LIFO?');
  });

  it('cuts long prompts to the limit with an ellipsis', () => {
    const title = questionTitle('word '.repeat(100));
    expect(title).toHaveLength(RESULTS_QUESTION_TITLE_LENGTH);
    expect(title.endsWith('…')).toBe(true);
  });
});

describe('buildStats', () => {
  const questions = [
    { id: 'q1', stem: 'First' },
    { id: 'q2', stem: 'Second' },
  ];

  it('puts the summary, distribution and questions together', () => {
    const stats = buildStats({
      participants: 4,
      attempts: [scored(15), scored(9), scored(3)],
      questions,
      correctByQuestion: new Map([['q1', 2]]),
    });

    expect(stats).toEqual({
      summary: {
        submitted: 3,
        participants: 4,
        averagePercent: 60,
        medianPercent: 60,
        highestPercent: 100,
        averageDurationSec: 600,
      },
      distribution: [0, 0, 1, 0, 0, 0, 1, 0, 0, 1],
      questions: [
        { questionId: 'q1', position: 1, title: 'First', percentCorrect: 67 },
        { questionId: 'q2', position: 2, title: 'Second', percentCorrect: 0 },
      ],
    });
  });

  it('has no percentages before anyone submits', () => {
    const stats = buildStats({
      participants: 2,
      attempts: [],
      questions,
      correctByQuestion: new Map(),
    });

    expect(stats.summary.submitted).toBe(0);
    expect(stats.questions.map(({ percentCorrect }) => percentCorrect)).toEqual([null, null]);
  });
});
