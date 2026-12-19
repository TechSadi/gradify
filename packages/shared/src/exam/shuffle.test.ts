import { describe, expect, it } from 'vitest';
import { buildAttemptOrder, createRandom, shuffle } from './shuffle';

const SEED = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b';
const numbers = Array.from({ length: 50 }, (_, index) => index);

describe('createRandom', () => {
  it('repeats the same numbers for the same seed', () => {
    const first = createRandom(SEED);
    const second = createRandom(SEED);
    for (let i = 0; i < 100; i++) expect(first()).toBe(second());
  });

  it('gives other numbers for a seed that differs in one character', () => {
    expect(createRandom(SEED)()).not.toBe(createRandom(SEED.replace('5b', '5c'))());
  });

  it('stays from 0 up to, but not including, 1', () => {
    const random = createRandom('range');
    for (let i = 0; i < 10_000; i++) {
      const value = random();
      expect(value >= 0 && value < 1).toBe(true);
    }
  });
});

describe('shuffle', () => {
  it('keeps every item exactly once and leaves the input alone', () => {
    const input = [...numbers];
    const result = shuffle(input, createRandom(SEED));
    expect(result).not.toEqual(numbers);
    expect(result.toSorted((a, b) => a - b)).toEqual(numbers);
    expect(input).toEqual(numbers);
  });

  it('pins one order, so a change to the algorithm is noticed', () => {
    expect(shuffle(['a', 'b', 'c', 'd', 'e', 'f'], createRandom('pinned'))).toMatchInlineSnapshot(`
      [
        "c",
        "f",
        "e",
        "d",
        "b",
        "a",
      ]
    `);
  });

  it.each([[[]], [['only']]])('handles %j', (items) => {
    expect(shuffle(items, createRandom(SEED))).toEqual(items);
  });

  it('puts each item in each place about equally often', () => {
    const rounds = 8_000;
    const counts = [0, 1, 2, 3].map(() => [0, 0, 0, 0]);
    for (let round = 0; round < rounds; round++) {
      shuffle([0, 1, 2, 3], createRandom(`attempt-${round}`)).forEach((item, place) => {
        counts[item]![place]! += 1;
      });
    }
    for (const count of counts.flat()) {
      expect(Math.abs(count - rounds / 4)).toBeLessThan(rounds * 0.03);
    }
  });
});

describe('buildAttemptOrder', () => {
  const version = {
    questions: Array.from({ length: 20 }, (_, index) =>
      index % 4 === 0
        ? { id: `q${index}`, type: 'true_false' as const, options: [true, false] as [true, false] }
        : {
            id: `q${index}`,
            type: 'mcq' as const,
            options: ['o1', 'o2', 'o3', 'o4', 'o5', 'o6'].map((id) => ({ id, text: id })),
          },
    ),
  };
  const questionIds = version.questions.map(({ id }) => id);
  const mcqIds = version.questions.filter(({ type }) => type === 'mcq').map(({ id }) => id);
  const optionIds = ['o1', 'o2', 'o3', 'o4', 'o5', 'o6'];
  const both = { shuffleQuestions: true, shuffleOptions: true };

  it('gives the same order for the same attempt, and another for another attempt', () => {
    const order = buildAttemptOrder(version, both, SEED);
    expect(buildAttemptOrder(version, both, SEED)).toEqual(order);
    const other = buildAttemptOrder(version, both, 'another-attempt');
    expect(other.questionOrder).not.toEqual(order.questionOrder);
    expect(other.optionOrders).not.toEqual(order.optionOrders);
  });

  it('keeps every question and option, and orders options for multiple choice only', () => {
    const { questionOrder, optionOrders } = buildAttemptOrder(version, both, SEED);
    expect(questionOrder.toSorted()).toEqual(questionIds.toSorted());
    expect(Object.keys(optionOrders).toSorted()).toEqual(mcqIds.toSorted());
    for (const order of Object.values(optionOrders)) expect(order.toSorted()).toEqual(optionIds);
  });

  it('does not use one option order for every question', () => {
    const { optionOrders } = buildAttemptOrder(version, both, SEED);
    expect(new Set(Object.values(optionOrders).map(String)).size).toBeGreaterThan(5);
  });

  it("keeps the teacher's order when shuffling is off", () => {
    const off = { shuffleQuestions: false, shuffleOptions: false };
    const { questionOrder, optionOrders } = buildAttemptOrder(version, off, SEED);
    expect(questionOrder).toEqual(questionIds);
    expect(optionOrders).toEqual(Object.fromEntries(mcqIds.map((id) => [id, optionIds])));
  });

  it('shuffles questions and options independently', () => {
    const all = buildAttemptOrder(version, both, SEED);
    const questionsOnly = buildAttemptOrder(version, { ...both, shuffleOptions: false }, SEED);
    const optionsOnly = buildAttemptOrder(version, { ...both, shuffleQuestions: false }, SEED);
    expect(questionsOnly.questionOrder).toEqual(all.questionOrder);
    expect(optionsOnly.optionOrders).toEqual(all.optionOrders);
    expect(optionsOnly.questionOrder).toEqual(questionIds);
  });
});
