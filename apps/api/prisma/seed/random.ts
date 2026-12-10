/** Repeatable random numbers from 0 to 1 (mulberry32), so every seed gives the same results. */
export function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Picks `count` items. An item with a higher weight is more likely to be picked. */
export function pickWeighted<T>(
  items: readonly T[],
  count: number,
  weight: (item: T) => number,
  random: () => number,
): Set<T> {
  const keyed = items.map((item) => ({ item, key: random() ** (1 / weight(item)) }));
  keyed.sort((a, b) => b.key - a.key);
  return new Set(keyed.slice(0, count).map(({ item }) => item));
}

export function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const keyed = items.map((item) => ({ item, key: random() }));
  return keyed.sort((a, b) => a.key - b.key).map(({ item }) => item);
}
