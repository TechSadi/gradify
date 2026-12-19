import type { PublishedQuestion } from '../schemas/question';
import type { SessionSettings } from '../types/realtime';

/**
 * Repeatable numbers from 0 up to 1: the seed is hashed (xmur3), then drives mulberry32.
 * Good for ordering questions, not for secrets.
 */
export function createRandom(seed: string): () => number {
  let state = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    state = Math.imul(state ^ seed.charCodeAt(i), 3432918353);
    state = (state << 13) | (state >>> 19);
  }
  state = Math.imul(state ^ (state >>> 16), 2246822507);
  state = Math.imul(state ^ (state >>> 13), 3266489909);
  state ^= state >>> 16;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Fisher–Yates on a copy. */
export function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let last = result.length - 1; last > 0; last--) {
    const pick = Math.floor(random() * (last + 1));
    // Both indexes are inside the array.
    [result[last], result[pick]] = [result[pick] as T, result[last] as T];
  }
  return result;
}

type OrderFields<Q> = Q extends PublishedQuestion ? Pick<Q, 'id' | 'type' | 'options'> : never;
type OrderedQuestion = OrderFields<PublishedQuestion>;

export interface AttemptOrder {
  /** Question ids. */
  questionOrder: string[];
  /** Option ids per multiple choice question. True/false always shows True first. */
  optionOrders: Record<string, string[]>;
}

/**
 * The order one student sees. The seed is the attempt id. It is stored on the attempt and never
 * computed again, so changing this can't reorder an exam that has started.
 */
export function buildAttemptOrder(
  version: { questions: readonly OrderedQuestion[] },
  settings: Pick<SessionSettings, 'shuffleQuestions' | 'shuffleOptions'>,
  seed: string,
): AttemptOrder {
  // Each list has its own random numbers, so one setting doesn't change the other's order.
  const order = (ids: string[], enabled: boolean, list: string) =>
    enabled ? shuffle(ids, createRandom(`${seed}:${list}`)) : ids;

  const optionOrders: Record<string, string[]> = {};
  for (const question of version.questions) {
    if (question.type !== 'mcq') continue;
    const ids = question.options.map(({ id }) => id);
    optionOrders[question.id] = order(ids, settings.shuffleOptions, question.id);
  }
  return {
    questionOrder: order(
      version.questions.map(({ id }) => id),
      settings.shuffleQuestions,
      'questions',
    ),
    optionOrders,
  };
}
