import { randomUUID } from 'node:crypto';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { FallbackStore, MemoryStore, RedisStore } from '../../src/lib/redis';

describe('RedisStore', () => {
  let container: StartedTestContainer;
  let store: RedisStore;

  // The first run may pull the image.
  const CONTAINER_START_TIMEOUT_MS = 120_000;

  beforeAll(async () => {
    // The same image as docker-compose.yml.
    container = await new GenericContainer('redis:7-alpine').withExposedPorts(6379).start();
    store = new RedisStore(`redis://${container.getHost()}:${container.getMappedPort(6379)}`);
  }, CONTAINER_START_TIMEOUT_MS);
  afterAll(async () => {
    await store?.close();
    await container?.stop();
  });

  const key = () => `rl:test:${randomUUID()}`;

  it('allows up to the limit inside a sliding window', async () => {
    const k = key();
    for (let count = 1; count <= 3; count++) {
      expect(await store.hit(k, 3, 60_000)).toEqual({ allowed: true, count, retryAfterMs: 0 });
    }

    const refused = await store.hit(k, 3, 60_000);

    expect(refused).toMatchObject({ allowed: false, count: 3 });
    expect(refused.retryAfterMs).toBeGreaterThan(59_000);
    expect(refused.retryAfterMs).toBeLessThanOrEqual(60_000);
  });

  it('frees slots when hits leave the window, and the key expires', async () => {
    const k = key();
    await store.hit(k, 1, 500);
    expect((await store.hit(k, 1, 500)).allowed).toBe(false);

    await new Promise((resolve) => setTimeout(resolve, 800));

    expect((await store.hit(k, 1, 500)).allowed).toBe(true);
  });

  it('keeps a flag with a time to live, and deletes it', async () => {
    const k = key();
    expect(await store.flagTtl(k)).toBeNull();

    await store.setFlag(k, 60_000);
    const ttl = await store.flagTtl(k);
    expect(ttl).toBeGreaterThan(59_000);
    expect(ttl).toBeLessThanOrEqual(60_000);

    await store.del(k);
    expect(await store.flagTtl(k)).toBeNull();
  });

  it('falls back to memory without throwing when Redis is gone', async () => {
    const offline = new RedisStore('redis://127.0.0.1:1');
    const warn = jest.fn();
    const fallback = new FallbackStore(offline, new MemoryStore(), warn);

    try {
      expect(await fallback.hit('k', 1, 60_000)).toMatchObject({ allowed: true });
      expect(await fallback.hit('k', 1, 60_000)).toMatchObject({ allowed: false });
      expect(warn).toHaveBeenCalled();
    } finally {
      await offline.close();
    }
  });
});
