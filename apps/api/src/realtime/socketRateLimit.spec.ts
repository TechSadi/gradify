import {
  ANSWER_SAVE_RATE_LIMIT,
  CLIENT_EVENTS,
  CLOCK_RATE_LIMIT,
  INTEGRITY_RATE_LIMIT,
  LIVE_WATCH_RATE_LIMIT,
} from '@gradify/shared';
import { MemoryStore } from '../lib/redis';
import { identityKey, SOCKET_RATE_LIMITS, SocketRateLimiter } from './socketRateLimit';

const X = identityKey({ kind: 'student', participantId: 'x', sessionId: 's' });
const Y = identityKey({ kind: 'student', participantId: 'y', sessionId: 's' });
const TEACHER = identityKey({ kind: 'teacher', userId: 'x' });

async function hits(limiter: SocketRateLimiter, event: keyof typeof SOCKET_RATE_LIMITS, n: number) {
  const results = [];
  for (let i = 0; i < n; i++) results.push((await limiter.hit(event, X)).allowed);
  return results;
}

describe('socket rate limits', () => {
  afterEach(() => jest.useRealTimers());

  it('has a limit for every client event', () => {
    expect(Object.keys(SOCKET_RATE_LIMITS).sort()).toEqual(Object.values(CLIENT_EVENTS).sort());
  });

  it('uses the limits in docs/SOCKET-EVENTS.md', () => {
    expect(SOCKET_RATE_LIMITS['answer:save'].limit).toBe(ANSWER_SAVE_RATE_LIMIT);
    expect(SOCKET_RATE_LIMITS['clock:ping'].limit).toBe(CLOCK_RATE_LIMIT);
    expect(SOCKET_RATE_LIMITS['live:watch'].limit).toBe(LIVE_WATCH_RATE_LIMIT);
    expect(SOCKET_RATE_LIMITS['integrity:event'].limit).toBe(INTEGRITY_RATE_LIMIT);
  });

  it('refuses the hit over the limit', async () => {
    const limiter = new SocketRateLimiter(new MemoryStore());

    const results = await hits(limiter, 'clock:ping', CLOCK_RATE_LIMIT.max + 1);

    expect(results.filter(Boolean)).toHaveLength(CLOCK_RATE_LIMIT.max);
    expect(results.at(-1)).toBe(false);
  });

  it('refuses the 21st monitoring event, and still takes answers', async () => {
    const limiter = new SocketRateLimiter(new MemoryStore());

    const results = await hits(limiter, 'integrity:event', 21);

    expect(results).toEqual([...Array<boolean>(20).fill(true), false]);
    expect((await limiter.hit('answer:save', X)).allowed).toBe(true);
  });

  it('frees up once the window has passed', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-01T10:00:00Z') });
    const limiter = new SocketRateLimiter(new MemoryStore());
    await hits(limiter, 'clock:ping', CLOCK_RATE_LIMIT.max);

    jest.setSystemTime(Date.now() + CLOCK_RATE_LIMIT.windowMs + 1);

    expect((await limiter.hit('clock:ping', X)).allowed).toBe(true);
  });

  it('counts per identity, not per socket', async () => {
    const limiter = new SocketRateLimiter(new MemoryStore());
    await hits(limiter, 'clock:ping', CLOCK_RATE_LIMIT.max);

    expect((await limiter.hit('clock:ping', X)).allowed).toBe(false);
    expect((await limiter.hit('clock:ping', Y)).allowed).toBe(true);
    expect((await limiter.hit('clock:ping', TEACHER)).allowed).toBe(true);
  });

  it('keeps a budget per event, except for events that share one', async () => {
    const limiter = new SocketRateLimiter(new MemoryStore());
    await hits(limiter, 'clock:ping', CLOCK_RATE_LIMIT.max);
    expect((await limiter.hit('answer:save', X)).allowed).toBe(true);

    await hits(limiter, 'live:watch', LIVE_WATCH_RATE_LIMIT.max);
    expect((await limiter.hit('live:unwatch', X)).allowed).toBe(false);
  });

  it('tells a teacher and a student with the same id apart', () => {
    expect(identityKey({ kind: 'teacher', userId: 'a' })).not.toBe(
      identityKey({ kind: 'student', participantId: 'a', sessionId: 's' }),
    );
  });

  it('keeps its counters in memory by default', async () => {
    const limiter = new SocketRateLimiter();
    expect((await limiter.hit('answer:save', X)).allowed).toBe(true);
  });
});
