import { DEFAULT_MATCH_RULES, RESULTS_QUESTION_TITLE_LENGTH } from '@gradify/shared';
import {
  type AnswerRow,
  averageTimeOf,
  buildStats,
  binOf,
  commonWrongOf,
  discriminationOf,
  distributionOf,
  percentCorrectOf,
  questionTitle,
  rankOf,
  type ScoredAttempt,
  type StatsQuestion,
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

/** Attempts a1…aN out of 100 points, with the given percentages. */
const ranked = (percents: readonly number[]) =>
  percents.map((percent, index) => ({
    id: `a${String(index + 1).padStart(2, '0')}`,
    score: toHundredths(percent),
    maxScore: toHundredths(100),
  }));

/** The ids of the attempts at these 1-based positions. */
const ids = (...positions: number[]) =>
  new Set(positions.map((position) => `a${String(position).padStart(2, '0')}`));

describe('discriminationOf', () => {
  // Ten students, best first: 100, 90 … 10 %. k = round(0.27 × 10) = 3.
  const ten = ranked([100, 90, 80, 70, 60, 50, 40, 30, 20, 10]);

  it('is null under ten submitted attempts', () => {
    expect(discriminationOf(ten.slice(0, 9), ids(1, 2, 3))).toBeNull();
    expect(discriminationOf([], new Set())).toBeNull();
  });

  it('is upper-27 % minus lower-27 % share correct (N = 10, k = 3)', () => {
    // Upper a01–a03: 2 of 3 correct. Lower a08–a10: 1 of 3 correct. 2/3 − 1/3 = 0.33.
    expect(discriminationOf(ten, ids(1, 2, 8))).toBe(0.33);
    // Upper 3 of 3, lower 0 of 3: perfect discrimination.
    expect(discriminationOf(ten, ids(1, 2, 3))).toBe(1);
    // Only the weakest get it right.
    expect(discriminationOf(ten, ids(8, 9, 10))).toBe(-1);
  });

  it('ignores the middle of the class', () => {
    expect(discriminationOf(ten, ids(4, 5, 6, 7))).toBe(0);
  });

  it('is 0 when everyone or nobody is right', () => {
    expect(discriminationOf(ten, ids(1, 2, 3, 4, 5, 6, 7, 8, 9, 10))).toBe(0);
    expect(discriminationOf(ten, new Set())).toBe(0);
  });

  it('rounds the group size (N = 11 → k = 3, N = 13 → k = 4)', () => {
    // 0.27 × 11 = 2.97 → 3. Upper a01–a03 all right, lower a09–a11 none: 1.
    const eleven = ranked([100, 95, 90, 80, 70, 60, 50, 40, 30, 20, 10]);
    expect(discriminationOf(eleven, ids(1, 2, 3))).toBe(1);
    // a04 is in the middle, so it doesn't count: 2/3 − 0 = 0.67.
    expect(discriminationOf(eleven, ids(1, 2, 4))).toBe(0.67);
    // 0.27 × 13 = 3.51 → 4. Upper 3 of 4, lower 1 of 4: 0.5.
    const thirteen = ranked([100, 95, 90, 85, 80, 70, 60, 50, 40, 30, 20, 15, 10]);
    expect(discriminationOf(thirteen, ids(1, 2, 3, 13))).toBe(0.5);
  });

  it('orders by exact score, whatever the input order', () => {
    const shuffled = [...ten].reverse();
    expect(discriminationOf(shuffled, ids(1, 2, 8))).toBe(0.33);
  });

  it('breaks ties at the cut-off by attempt id, so the result is stable', () => {
    // a03 and a04 tie at 80 %: a03 is in the upper group, a04 isn't.
    const tied = ranked([100, 90, 80, 80, 60, 50, 40, 30, 20, 10]);
    expect(discriminationOf(tied, ids(3))).toBe(0.33);
    expect(discriminationOf(tied, ids(4))).toBe(0);
    expect(discriminationOf([...tied].reverse(), ids(3))).toBe(0.33);
  });

  it('works with different maximum scores', () => {
    // 9/10 = 90 % is above 80/100 = 80 %.
    const mixed = ranked([100, 80, 70, 60, 50, 40, 30, 20, 10, 5]);
    mixed[1] = { id: 'a02', score: toHundredths(9), maxScore: toHundredths(10) };
    mixed[0] = { id: 'a01', score: toHundredths(80), maxScore: toHundredths(100) };
    // Order: a02 (90), a01 (80), a03 (70) … so the upper group is a01–a03 either way.
    expect(discriminationOf(mixed, ids(2))).toBe(0.33);
  });
});

describe('averageTimeOf', () => {
  it('is the mean of the saved answers, in whole seconds', () => {
    expect(averageTimeOf([30_000, 45_000, 61_000])).toBe(45);
    expect(averageTimeOf([1_400, 1_600])).toBe(2);
  });

  it('leaves out answers with no time', () => {
    expect(averageTimeOf([0, 20_000, 40_000])).toBe(30);
  });

  it('is null without any time', () => {
    expect(averageTimeOf([])).toBeNull();
    expect(averageTimeOf([0, 0])).toBeNull();
  });
});

const mcq: StatsQuestion = {
  id: 'q1',
  stem: 'Which structure is LIFO?',
  type: 'mcq',
  options: [
    { id: 'o1', text: 'Queue' },
    { id: 'o2', text: 'Stack' },
    { id: 'o3', text: 'Heap' },
  ],
};
const trueFalse: StatsQuestion = { id: 'q2', stem: 'A heap is a BST.', type: 'true_false' };
const blank: StatsQuestion = {
  id: 'q3',
  stem: 'Height of a complete binary tree?',
  type: 'fill_blank',
  matchRules: DEFAULT_MATCH_RULES,
};

describe('commonWrongOf', () => {
  it('names the MCQ option chosen most often', () => {
    const wrong = [{ optionId: 'o1' }, { optionId: 'o3' }, { optionId: 'o3' }];
    expect(commonWrongOf(mcq, wrong)).toBe('Heap');
  });

  it('breaks an MCQ tie by option order', () => {
    expect(commonWrongOf(mcq, [{ optionId: 'o3' }, { optionId: 'o1' }])).toBe('Queue');
  });

  it('shows a single MCQ or true/false answer: they are not free text', () => {
    expect(commonWrongOf(mcq, [{ optionId: 'o3' }])).toBe('Heap');
    expect(commonWrongOf(trueFalse, [{ value: false }])).toBe('False');
  });

  it('ignores options the version does not have', () => {
    expect(commonWrongOf(mcq, [{ optionId: 'gone' }, { optionId: 'gone' }])).toBeNull();
  });

  it('says True or False, True first on a tie', () => {
    expect(commonWrongOf(trueFalse, [{ value: false }, { value: false }, { value: true }])).toBe(
      'False',
    );
    expect(commonWrongOf(trueFalse, [{ value: false }, { value: true }])).toBe('True');
  });

  it('groups typed answers by their normalized form', () => {
    // Case and accents are ignored by the default rules.
    const wrong = [{ text: 'N/2' }, { text: ' n/2 ' }, { text: 'log n' }];
    expect(commonWrongOf(blank, wrong)).toBe('n/2');
  });

  it('shows a typed answer only when at least two students gave it', () => {
    expect(commonWrongOf(blank, [{ text: 'my secret guess' }])).toBeNull();
    expect(commonWrongOf(blank, [{ text: 'a' }, { text: 'b' }, { text: 'c' }])).toBeNull();
  });

  it('breaks a typed tie alphabetically', () => {
    const wrong = [{ text: 'n' }, { text: 'log n' }, { text: 'n' }, { text: 'log n' }];
    expect(commonWrongOf(blank, wrong)).toBe('log n');
  });

  it('ignores empty answers and responses of another type', () => {
    expect(commonWrongOf(blank, [{ text: '' }, { text: '  ' }, { optionId: 'o1' }])).toBeNull();
    expect(commonWrongOf(mcq, [{ value: true }, null, 'x'])).toBeNull();
  });

  it('is null without wrong answers', () => {
    expect(commonWrongOf(mcq, [])).toBeNull();
  });
});

describe('rankOf', () => {
  it('ranks the highest first, ties sharing a rank (1, 2, 2, 4)', () => {
    expect(rankOf([70, 90, 80, 80])).toEqual([4, 1, 2, 2]);
  });

  it('gives everyone rank 1 when all are equal', () => {
    expect(rankOf([5, 5, 5])).toEqual([1, 1, 1]);
    expect(rankOf([])).toEqual([]);
  });
});

describe('buildStats', () => {
  const questions: StatsQuestion[] = [
    { ...mcq, stem: 'First' },
    { ...trueFalse, stem: 'Second' },
    { ...blank, stem: 'Third' },
  ];
  const answer = (attemptId: string, questionId: string, patch: Partial<AnswerRow>): AnswerRow => ({
    attemptId,
    questionId,
    isCorrect: false,
    response: null,
    timeSpentMs: 0,
    ...patch,
  });

  it('puts the summary, distribution and questions together', () => {
    const stats = buildStats({
      participants: 4,
      attempts: [
        { id: 'a1', ...scored(15) },
        { id: 'a2', ...scored(9) },
        { id: 'a3', ...scored(3) },
      ],
      questions,
      answers: [
        answer('a1', 'q1', { isCorrect: true, response: { optionId: 'o2' }, timeSpentMs: 20_000 }),
        answer('a2', 'q1', { isCorrect: true, response: { optionId: 'o2' }, timeSpentMs: 40_000 }),
        answer('a3', 'q1', { response: { optionId: 'o1' }, timeSpentMs: 30_000 }),
        answer('a1', 'q3', { response: { text: 'n/2' } }),
        answer('a2', 'q3', { response: { text: 'N/2' } }),
        // Not a submitted attempt: left out of everything.
        answer('a9', 'q1', { isCorrect: true, response: { optionId: 'o2' }, timeSpentMs: 99_000 }),
      ],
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
        {
          questionId: 'q1',
          position: 1,
          title: 'First',
          type: 'mcq',
          percentCorrect: 67,
          discrimination: null,
          averageTimeSec: 30,
          commonWrongAnswer: 'Queue',
        },
        {
          questionId: 'q2',
          position: 2,
          title: 'Second',
          type: 'true_false',
          percentCorrect: 0,
          discrimination: null,
          averageTimeSec: null,
          commonWrongAnswer: null,
        },
        {
          questionId: 'q3',
          position: 3,
          title: 'Third',
          type: 'fill_blank',
          percentCorrect: 0,
          discrimination: null,
          averageTimeSec: null,
          commonWrongAnswer: 'n/2',
        },
      ],
    });
  });

  it('works out the discrimination from ten submissions', () => {
    const attempts = Array.from({ length: 10 }, (_, index) => ({
      id: `a${String(index + 1).padStart(2, '0')}`,
      ...scored(15 - index),
    }));
    const stats = buildStats({
      participants: 10,
      attempts,
      questions: [questions[0]!],
      // The three best are right.
      answers: ['a01', 'a02', 'a03'].map((id) =>
        answer(id, 'q1', { isCorrect: true, response: { optionId: 'o2' } }),
      ),
    });
    expect(stats.questions[0]!.discrimination).toBe(1);
  });

  it('has no percentages before anyone submits', () => {
    const stats = buildStats({ participants: 2, attempts: [], questions, answers: [] });

    expect(stats.summary.submitted).toBe(0);
    expect(stats.questions.map(({ percentCorrect }) => percentCorrect)).toEqual([null, null, null]);
  });
});
