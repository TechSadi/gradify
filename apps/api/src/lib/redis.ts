import { createHash, randomBytes } from 'node:crypto';
import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env';

/**
 * Counters for rate limits and the sign-in lockout. Redis (Upstash in production) when
 * REDIS_URL is set, memory otherwise. Nothing else may use Redis (free-tier budget).
 */
export interface RateLimitStore {
  /** Records one hit in a sliding window unless the limit is already reached. */
  hit(key: string, max: number, windowMs: number): Promise<HitResult>;
  setFlag(key: string, ttlMs: number): Promise<void>;
  /** Milliseconds until the flag expires, or null when it is not set. */
  flagTtl(key: string): Promise<number | null>;
  /** Removes the counter and the flag with this key. */
  del(key: string): Promise<void>;
}

export interface HitResult {
  allowed: boolean;
  /** Hits in the window, this one included when allowed. */
  count: number;
  /** When refused: how long until a slot frees up. */
  retryAfterMs: number;
}

/** Store for the routes' limits and the lockout. */
export const RATE_LIMIT_STORE = Symbol('RATE_LIMIT_STORE');
/** In-memory store for the global per-IP limit, so ordinary requests cost no Redis command. */
export const GLOBAL_RATE_LIMIT_STORE = Symbol('GLOBAL_RATE_LIMIT_STORE');

/** A store key that never holds the raw identity (an email or an IP address). */
export function rateLimitKey(name: string, identity: string): string {
  const digest = createHash('sha256').update(`${name}:${identity}`).digest('hex');
  return `rl:${name}:${digest.slice(0, 32)}`;
}

// Prune expired keys at most this often, on access: no timers, so an idle API does nothing.
const SWEEP_EVERY_MS = 60_000;

export class MemoryStore implements RateLimitStore {
  private readonly hits = new Map<string, { times: number[]; windowMs: number }>();
  private readonly flags = new Map<string, number>();
  private lastSweep = Date.now();

  /** Keys held, for tests. */
  get size(): number {
    return this.hits.size + this.flags.size;
  }

  async hit(key: string, max: number, windowMs: number): Promise<HitResult> {
    const now = Date.now();
    this.sweep(now);
    const entry = this.hits.get(key) ?? { times: [], windowMs };
    entry.windowMs = windowMs;
    entry.times = entry.times.filter((time) => time > now - windowMs);

    if (entry.times.length < max) {
      entry.times.push(now);
      this.hits.set(key, entry);
      return { allowed: true, count: entry.times.length, retryAfterMs: 0 };
    }
    this.hits.set(key, entry);
    const oldest = entry.times[0] ?? now;
    return { allowed: false, count: entry.times.length, retryAfterMs: oldest + windowMs - now };
  }

  async setFlag(key: string, ttlMs: number): Promise<void> {
    this.flags.set(key, Date.now() + ttlMs);
  }

  async flagTtl(key: string): Promise<number | null> {
    const expiresAt = this.flags.get(key);
    if (expiresAt === undefined) return null;
    const left = expiresAt - Date.now();
    if (left > 0) return left;
    this.flags.delete(key);
    return null;
  }

  async del(key: string): Promise<void> {
    this.hits.delete(key);
    this.flags.delete(key);
  }

  private sweep(now: number): void {
    if (now - this.lastSweep < SWEEP_EVERY_MS) return;
    this.lastSweep = now;
    for (const [key, { times, windowMs }] of this.hits) {
      if (times.every((time) => time <= now - windowMs)) this.hits.delete(key);
    }
    for (const [key, expiresAt] of this.flags) {
      if (expiresAt <= now) this.flags.delete(key);
    }
  }
}

// A sliding-window log in a sorted set. One EVALSHA per hit: one Upstash command.
// Refused hits are not recorded, so the set never holds more than `max` members.
const HIT_SCRIPT = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local max = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count < max then
  redis.call('ZADD', key, now, ARGV[4])
  redis.call('PEXPIRE', key, window)
  return {1, count + 1, 0}
end
local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
return {0, count, tonumber(oldest[2]) + window - now}
`;

/**
 * A request waits at most about this long for Redis before the memory fallback answers. Upstash
 * over TLS can take over a second, and a script that timed out here may still run there, which
 * would count the hit in both stores.
 */
export const REDIS_TIMEOUTS = { connectMs: 3_000, commandMs: 2_500 } as const;

type ScriptedRedis = Redis & {
  rateLimitHit(
    key: string,
    now: number,
    windowMs: number,
    max: number,
    member: string,
  ): Promise<[number, number, number]>;
};

export class RedisStore implements RateLimitStore {
  private readonly redis: ScriptedRedis;

  constructor(url: string, onError: (error: Error) => void = () => {}) {
    this.redis = new Redis(url, {
      // Connects on the first command, so tests and a cold start open nothing.
      lazyConnect: true,
      connectTimeout: REDIS_TIMEOUTS.connectMs,
      commandTimeout: REDIS_TIMEOUTS.commandMs,
      maxRetriesPerRequest: 1,
      // Back off up to 30 s between reconnects; ioredis sends nothing while idle.
      retryStrategy: (times) => Math.min(times * 500, 30_000),
    }) as ScriptedRedis;
    // Without a listener, an "error" event would crash the process.
    this.redis.on('error', onError);
    this.redis.defineCommand('rateLimitHit', { numberOfKeys: 1, lua: HIT_SCRIPT });
  }

  async hit(key: string, max: number, windowMs: number): Promise<HitResult> {
    const member = `${Date.now()}-${randomBytes(6).toString('hex')}`;
    const [allowed, count, retryAfterMs] = await this.redis.rateLimitHit(
      key,
      Date.now(),
      windowMs,
      max,
      member,
    );
    return { allowed: allowed === 1, count, retryAfterMs: Math.max(0, retryAfterMs) };
  }

  async setFlag(key: string, ttlMs: number): Promise<void> {
    await this.redis.set(`${key}:flag`, '1', 'PX', ttlMs);
  }

  async flagTtl(key: string): Promise<number | null> {
    const ttl = await this.redis.pttl(`${key}:flag`);
    return ttl > 0 ? ttl : null;
  }

  async del(key: string): Promise<void> {
    await this.redis.del(key, `${key}:flag`);
  }

  async close(): Promise<void> {
    this.redis.disconnect();
  }
}

/** Uses the primary store, and memory whenever it fails, so a Redis outage never blocks sign-in. */
export class FallbackStore implements RateLimitStore {
  constructor(
    private readonly primary: RateLimitStore,
    private readonly fallback: RateLimitStore,
    private readonly warn: (error: unknown) => void,
  ) {}

  hit(key: string, max: number, windowMs: number): Promise<HitResult> {
    return this.run((store) => store.hit(key, max, windowMs));
  }

  setFlag(key: string, ttlMs: number): Promise<void> {
    return this.run((store) => store.setFlag(key, ttlMs));
  }

  flagTtl(key: string): Promise<number | null> {
    return this.run((store) => store.flagTtl(key));
  }

  del(key: string): Promise<void> {
    return this.run((store) => store.del(key));
  }

  private async run<T>(call: (store: RateLimitStore) => Promise<T>): Promise<T> {
    try {
      return await call(this.primary);
    } catch (error) {
      this.warn(error);
      return call(this.fallback);
    }
  }
}

// Connection errors repeat while Redis is down; log one line per minute at most.
const ERROR_LOG_INTERVAL_MS = 60_000;

@Injectable()
class RedisLifecycle implements OnApplicationShutdown {
  private readonly logger = new Logger('Redis');
  private lastLog = 0;
  readonly redis: RedisStore | null;
  readonly store: RateLimitStore;

  constructor(@Inject(ENV) env: Pick<Env, 'REDIS_URL'>) {
    const memory = new MemoryStore();
    if (!env.REDIS_URL) {
      this.redis = null;
      this.store = memory;
      return;
    }
    this.redis = new RedisStore(env.REDIS_URL, (error) => this.logError(error));
    this.store = new FallbackStore(this.redis, memory, (error) => this.logError(error));
  }

  async onApplicationShutdown(): Promise<void> {
    await this.redis?.close();
  }

  private logError(error: unknown): void {
    const now = Date.now();
    if (now - this.lastLog < ERROR_LOG_INTERVAL_MS) return;
    this.lastLog = now;
    this.logger.warn({ err: error }, 'Redis failed; rate limits use memory');
  }
}

@Global()
@Module({
  providers: [
    RedisLifecycle,
    {
      provide: RATE_LIMIT_STORE,
      useFactory: (lifecycle: RedisLifecycle) => lifecycle.store,
      inject: [RedisLifecycle],
    },
    { provide: GLOBAL_RATE_LIMIT_STORE, useFactory: () => new MemoryStore() },
  ],
  exports: [RATE_LIMIT_STORE, GLOBAL_RATE_LIMIT_STORE],
})
export class RedisModule {}
