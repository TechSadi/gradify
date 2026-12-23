import {
  FallbackStore,
  MemoryStore,
  REDIS_TIMEOUTS,
  type RateLimitStore,
  rateLimitKey,
} from './redis';

describe('MemoryStore', () => {
  let store: MemoryStore;
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-01T10:00:00Z') });
    store = new MemoryStore();
  });
  afterEach(() => jest.useRealTimers());

  it('allows up to the limit inside a sliding window', async () => {
    for (let count = 1; count <= 3; count++) {
      expect(await store.hit('k', 3, 60_000)).toEqual({ allowed: true, count, retryAfterMs: 0 });
      jest.advanceTimersByTime(10_000);
    }

    // The first hit was 30 s ago, so it leaves the window in 30 s.
    expect(await store.hit('k', 3, 60_000)).toEqual({
      allowed: false,
      count: 3,
      retryAfterMs: 30_000,
    });
  });

  it('frees a slot once the oldest hit is out of the window', async () => {
    await store.hit('k', 2, 60_000);
    jest.advanceTimersByTime(30_000);
    await store.hit('k', 2, 60_000);
    expect((await store.hit('k', 2, 60_000)).allowed).toBe(false);

    jest.advanceTimersByTime(30_001);

    expect(await store.hit('k', 2, 60_000)).toMatchObject({ allowed: true, count: 2 });
  });

  it('does not count refused hits, so waiting is enough', async () => {
    await store.hit('k', 1, 60_000);
    for (let i = 0; i < 10; i++) await store.hit('k', 1, 60_000);

    jest.advanceTimersByTime(60_001);

    expect((await store.hit('k', 1, 60_000)).allowed).toBe(true);
  });

  it('keeps keys apart', async () => {
    await store.hit('a', 1, 60_000);

    expect((await store.hit('b', 1, 60_000)).allowed).toBe(true);
  });

  it('keeps a flag until it expires and reports the time left', async () => {
    expect(await store.flagTtl('lock')).toBeNull();

    await store.setFlag('lock', 15 * 60_000);
    jest.advanceTimersByTime(60_000);
    expect(await store.flagTtl('lock')).toBe(14 * 60_000);

    jest.advanceTimersByTime(14 * 60_000);
    expect(await store.flagTtl('lock')).toBeNull();
  });

  it('deletes counters and flags', async () => {
    await store.hit('k', 1, 60_000);
    await store.setFlag('k', 60_000);

    await store.del('k');

    expect((await store.hit('k', 1, 60_000)).allowed).toBe(true);
    expect(await store.flagTtl('k')).toBeNull();
  });

  it('forgets idle keys, so memory does not grow with every IP', async () => {
    for (let i = 0; i < 100; i++) await store.hit(`ip-${i}`, 5, 60_000);
    jest.advanceTimersByTime(60_001);

    await store.hit('other', 5, 60_000);

    expect(store.size).toBe(1);
  });
});

describe('FallbackStore', () => {
  const failing: RateLimitStore = {
    hit: () => Promise.reject(new Error('down')),
    setFlag: () => Promise.reject(new Error('down')),
    flagTtl: () => Promise.reject(new Error('down')),
    del: () => Promise.reject(new Error('down')),
  };

  it('uses memory when the primary store fails, and warns', async () => {
    const warn = jest.fn();
    const store = new FallbackStore(failing, new MemoryStore(), warn);

    expect(await store.hit('k', 1, 60_000)).toMatchObject({ allowed: true });
    expect(await store.hit('k', 1, 60_000)).toMatchObject({ allowed: false });
    await store.setFlag('f', 60_000);
    expect(await store.flagTtl('f')).toBeGreaterThan(0);
    await expect(store.del('f')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});

describe('rateLimitKey', () => {
  it('never holds the raw identity', () => {
    const key = rateLimitKey('signin-fail', 'Ada@Example.com');

    expect(key).toMatch(/^rl:signin-fail:[0-9a-f]{32}$/);
    expect(key).not.toContain('Example');
    expect(rateLimitKey('signin-fail', 'Ada@Example.com')).toBe(key);
    expect(rateLimitKey('signup', 'Ada@Example.com')).not.toBe(key);
  });
});

describe('REDIS_TIMEOUTS', () => {
  // Upstash over TLS can take over a second; a timed-out script may still run there, so a
  // tight timeout counts the hit twice (Redis and the memory fallback).
  it('give Upstash a few seconds before memory answers', () => {
    expect(REDIS_TIMEOUTS).toEqual({ connectMs: 3_000, commandMs: 2_500 });
  });
});
