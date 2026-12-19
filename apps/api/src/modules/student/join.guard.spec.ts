import type { ExecutionContext } from '@nestjs/common';
import type { PinoLogger } from 'nestjs-pino';
import { MemoryStore } from '../../lib/redis';
import { JOIN_ANOMALY_FLAG, JoinGuard, JoinLimiter, withMinDuration } from './join.guard';

const ANOMALY = { maxWrongCodes: 3, windowMs: 60_000, flagMs: 15 * 60_000 };

function setup() {
  const store = new MemoryStore();
  const warn = jest.fn();
  const logger = { setContext: jest.fn(), warn } as unknown as PinoLogger;
  const limiter = new JoinLimiter(store, ANOMALY, logger);
  const guard = new JoinGuard(limiter);
  const join = (ip: string) =>
    guard.canActivate({
      switchToHttp: () => ({ getRequest: () => ({ ip }) }),
    } as unknown as ExecutionContext);
  return { store, limiter, warn, join };
}

describe('JoinGuard', () => {
  it('lets 10 attempts a minute through from one IP and refuses the 11th', async () => {
    const { join } = setup();
    for (let i = 0; i < 10; i++) await expect(join('203.0.113.1')).resolves.toBe(true);

    await expect(join('203.0.113.1')).rejects.toThrow(
      expect.objectContaining({ code: 'RATE_LIMITED', retryAfterSec: 60 }),
    );
    await expect(join('203.0.113.2')).resolves.toBe(true);
  });

  it('refuses the 51st attempt in an hour', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-01T10:00:00Z') });
    try {
      const { join } = setup();
      for (let i = 0; i < 50; i++) {
        if (i % 10 === 0) jest.advanceTimersByTime(61_000);
        await expect(join('203.0.113.3')).resolves.toBe(true);
      }
      jest.advanceTimersByTime(61_000);

      await expect(join('203.0.113.3')).rejects.toThrow(
        expect.objectContaining({ code: 'RATE_LIMITED' }),
      );
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('JoinLimiter', () => {
  it('flags join once more than maxWrongCodes wrong codes arrive in the window', async () => {
    const { store, limiter, warn } = setup();
    for (let i = 0; i < 3; i++) await limiter.countWrongCode();
    expect(await limiter.underAttack()).toBe(false);

    await limiter.countWrongCode();
    await limiter.countWrongCode();

    expect(await limiter.underAttack()).toBe(true);
    expect(await store.flagTtl(JOIN_ANOMALY_FLAG)).toBeGreaterThan(14 * 60_000);
    // One warning, with no IP, code or name in it.
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith({ security: true }, expect.any(String));
  });
});

describe('withMinDuration', () => {
  it('waits out the rest of the minimum, for answers and errors alike', async () => {
    const sleep = jest.fn(async () => {});

    await expect(withMinDuration(150, async () => 'ok', sleep)).resolves.toBe('ok');
    await expect(
      withMinDuration(150, async () => Promise.reject(new Error('no')), sleep),
    ).rejects.toThrow('no');

    expect(sleep).toHaveBeenCalledTimes(2);
    for (const [ms] of sleep.mock.calls as unknown as [number][]) {
      expect(ms).toBeGreaterThan(100);
      expect(ms).toBeLessThanOrEqual(150);
    }
  });

  it('does not wait when there is no minimum or it already passed', async () => {
    const sleep = jest.fn(async () => {});

    await withMinDuration(0, async () => 'ok', sleep);

    expect(sleep).not.toHaveBeenCalled();
  });
});
