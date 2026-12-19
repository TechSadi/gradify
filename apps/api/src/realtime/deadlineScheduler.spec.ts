import { MAX_TIMEOUT_MS } from '@gradify/shared';
import { Logger } from '@nestjs/common';
import { KeyedLock } from '../lib/keyedLock';
import type { PrismaService } from '../prisma/prisma.service';
import { DeadlineScheduler, type Finalizer } from './deadlineScheduler';

const SWEEP_MS = 1_000;

type RawCall = [TemplateStringsArray, ...unknown[]];
const isCount = ([sql]: RawCall) => sql.join('?').includes('count(*)');

describe('DeadlineScheduler', () => {
  let queryRaw: jest.Mock;
  let executeRaw: jest.Mock;
  let finalize: jest.Mock<ReturnType<Finalizer>, Parameters<Finalizer>>;
  let scheduler: DeadlineScheduler;
  let logError: jest.SpyInstance;
  /** What the database says is in progress; by default it agrees with the scheduler. */
  let dbOpen: (() => number) | undefined;
  /** The deadline queries (overdue attempts), without the open-attempt counts. */
  const overdueQueries = () => (queryRaw.mock.calls as RawCall[]).filter((call) => !isCount(call));

  beforeEach(() => {
    jest.useFakeTimers();
    logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    dbOpen = undefined;
    queryRaw = jest.fn((...call: RawCall) =>
      Promise.resolve(
        isCount(call) ? [{ count: BigInt(dbOpen ? dbOpen() : scheduler.openAttempts) }] : [],
      ),
    );
    executeRaw = jest.fn().mockResolvedValue(1);
    finalize = jest.fn().mockResolvedValue(undefined);
    const prisma = { $queryRaw: queryRaw, $executeRaw: executeRaw } as unknown as PrismaService;
    scheduler = new DeadlineScheduler(prisma, new KeyedLock(), { sweepIntervalMs: SWEEP_MS });
    scheduler.setFinalizer(finalize);
  });
  afterEach(() => {
    scheduler.stop();
    jest.useRealTimers();
    logError.mockRestore();
  });

  describe('exact timeouts', () => {
    it('submits an attempt with time_up when its time comes, not before', async () => {
      scheduler.armAttempt('a', Date.now() + 5_000);

      await jest.advanceTimersByTimeAsync(4_999);
      expect(finalize).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);

      expect(finalize).toHaveBeenCalledTimes(1);
      expect(finalize).toHaveBeenCalledWith('a', 'time_up');
    });

    it('fires at once for a time already past', async () => {
      scheduler.armAttempt('a', Date.now() - 1_000);

      await jest.advanceTimersByTimeAsync(0);

      expect(finalize).toHaveBeenCalledWith('a', 'time_up');
    });

    it('keeps one timer per attempt: arming again replaces it', async () => {
      scheduler.armAttempt('a', Date.now() + 1_000);
      scheduler.armAttempt('a', Date.now() + 3_000);

      await jest.advanceTimersByTimeAsync(2_000);
      expect(finalize).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1_000);

      expect(finalize).toHaveBeenCalledTimes(1);
    });

    it('caps a timeout longer than setTimeout takes, then arms it again', async () => {
      scheduler.armAttempt('a', Date.now() + MAX_TIMEOUT_MS + 60_000);

      await jest.advanceTimersByTimeAsync(MAX_TIMEOUT_MS);
      expect(finalize).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(59_999);
      expect(finalize).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);

      expect(finalize).toHaveBeenCalledTimes(1);
    });

    it('forgets the timer of an attempt that closed', async () => {
      scheduler.attemptOpened();
      scheduler.armAttempt('a', Date.now() + 1_000);

      scheduler.attemptClosed('a');
      await jest.advanceTimersByTimeAsync(1_000);

      expect(finalize).not.toHaveBeenCalled();
    });

    it('logs a failed auto-submit instead of throwing', async () => {
      finalize.mockRejectedValueOnce(new Error('database asleep'));
      scheduler.armAttempt('a', Date.now() + 10);

      await jest.advanceTimersByTimeAsync(10);

      expect(finalize).toHaveBeenCalledTimes(1);
      expect(logError).toHaveBeenCalledWith(
        expect.objectContaining({ attemptId: 'a' }),
        'Auto-submit failed',
      );
    });

    it('fires nothing after stop', async () => {
      scheduler.armAttempt('a', Date.now() + 1_000);
      scheduler.armWindowClose('s', Date.now() + 1_000);

      scheduler.stop();
      scheduler.armAttempt('b', Date.now() + 1_000);
      await jest.advanceTimersByTimeAsync(2_000);

      expect(finalize).not.toHaveBeenCalled();
      expect(executeRaw).not.toHaveBeenCalled();
    });
  });

  describe('window close', () => {
    it('ends the session when its window closes, not before', async () => {
      scheduler.armWindowClose('s', Date.now() + 5_000);

      await jest.advanceTimersByTimeAsync(4_999);
      expect(executeRaw).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);

      expect(executeRaw).toHaveBeenCalledTimes(1);
      const [sql, ...values] = executeRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
      expect(sql.join('?')).toMatch(/window_closed/);
      expect(values).toContain('s');
    });
  });

  describe('a timer that fires early by the scheduler clock', () => {
    // Node may run a timer a millisecond before Date.now() reaches its due time. Fired then,
    // the close finds `closes_at <= now` false and nothing would ever try again.
    let lag: number;
    let early: DeadlineScheduler;
    beforeEach(() => {
      lag = 0;
      const prisma = { $queryRaw: queryRaw, $executeRaw: executeRaw } as unknown as PrismaService;
      early = new DeadlineScheduler(prisma, new KeyedLock(), {
        sweepIntervalMs: SWEEP_MS,
        now: () => Date.now() - lag,
      });
      early.setFinalizer(finalize);
    });
    afterEach(() => early.stop());

    it('waits out the rest before closing the window', async () => {
      early.armWindowClose('s', Date.now() + 5_000);
      lag = 1;

      await jest.advanceTimersByTimeAsync(5_000);
      expect(executeRaw).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(executeRaw).toHaveBeenCalledTimes(1);
    });

    it('waits out the rest before submitting the attempt', async () => {
      early.armAttempt('a', Date.now() + 5_000);
      lag = 1;

      await jest.advanceTimersByTimeAsync(5_000);
      expect(finalize).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(finalize).toHaveBeenCalledWith('a', 'time_up');
    });
  });

  describe('sweeper', () => {
    it('runs only while an attempt is open, and stops when none is', async () => {
      expect(scheduler.isSweeping()).toBe(false);
      await jest.advanceTimersByTimeAsync(SWEEP_MS * 3);
      expect(overdueQueries()).toHaveLength(0);

      scheduler.attemptOpened();
      scheduler.attemptOpened();
      expect(scheduler.isSweeping()).toBe(true);
      await jest.advanceTimersByTimeAsync(SWEEP_MS);
      expect(overdueQueries()).toHaveLength(1);

      scheduler.attemptClosed();
      expect(scheduler.isSweeping()).toBe(true);
      scheduler.attemptClosed();
      expect(scheduler.isSweeping()).toBe(false);
      expect(scheduler.openAttempts).toBe(0);
      await jest.advanceTimersByTimeAsync(SWEEP_MS * 3);

      expect(overdueQueries()).toHaveLength(1);
    });

    it('never counts below zero', () => {
      scheduler.attemptClosed();
      scheduler.attemptOpened();

      expect(scheduler.openAttempts).toBe(1);
      expect(scheduler.isSweeping()).toBe(true);
    });

    it('counts an attempt opened before boot recovery once, so it can stop again', async () => {
      scheduler.attemptOpened();
      dbOpen = () => 1; // The database already holds the attempt this process opened.

      scheduler.onApplicationBootstrap();
      await scheduler.whenRecovered();

      expect(scheduler.openAttempts).toBe(1);
      expect(scheduler.isSweeping()).toBe(true);
      scheduler.attemptClosed();
      expect(scheduler.isSweeping()).toBe(false);
    });

    it('re-syncs the count from the database after a sweep that finds nothing, and stops at 0', async () => {
      scheduler.attemptOpened();
      scheduler.attemptOpened();
      dbOpen = () => 0; // Both ended where this process could not see it.

      await jest.advanceTimersByTimeAsync(SWEEP_MS);

      expect(scheduler.openAttempts).toBe(0);
      expect(scheduler.isSweeping()).toBe(false);
      await jest.advanceTimersByTimeAsync(SWEEP_MS * 3);
      expect(overdueQueries()).toHaveLength(1);
    });

    it('keeps sweeping when the database still has attempts open', async () => {
      scheduler.attemptOpened();
      dbOpen = () => 3;

      await jest.advanceTimersByTimeAsync(SWEEP_MS);

      expect(scheduler.openAttempts).toBe(3);
      expect(scheduler.isSweeping()).toBe(true);
    });

    it('submits every overdue attempt it finds with time_up', async () => {
      queryRaw.mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }]);
      scheduler.attemptOpened();

      await jest.advanceTimersByTimeAsync(SWEEP_MS);

      expect(finalize.mock.calls).toEqual([
        ['a', 'time_up'],
        ['b', 'time_up'],
      ]);
    });

    it('goes on after one attempt fails, and sweeps again next time', async () => {
      queryRaw.mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }]).mockResolvedValueOnce([]);
      finalize.mockRejectedValueOnce(new Error('bad snapshot'));
      scheduler.attemptOpened();

      await jest.advanceTimersByTimeAsync(SWEEP_MS);
      expect(finalize.mock.calls.map(([id]) => id)).toEqual(['a', 'b']);
      await jest.advanceTimersByTimeAsync(SWEEP_MS);

      expect(overdueQueries()).toHaveLength(2);
      expect(scheduler.isSweeping()).toBe(true);
    });

    it('goes on after the query fails', async () => {
      queryRaw.mockRejectedValueOnce(new Error('connection lost'));
      scheduler.attemptOpened();

      await jest.advanceTimersByTimeAsync(SWEEP_MS * 2);

      expect(overdueQueries()).toHaveLength(2);
    });

    it('stops on stop', async () => {
      scheduler.attemptOpened();

      scheduler.stop();
      scheduler.attemptOpened();
      await jest.advanceTimersByTimeAsync(SWEEP_MS * 2);

      expect(scheduler.isSweeping()).toBe(false);
      expect(queryRaw).not.toHaveBeenCalled();
    });
  });
});
