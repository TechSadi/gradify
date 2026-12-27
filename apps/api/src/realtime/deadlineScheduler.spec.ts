import { MAX_TIMEOUT_MS } from '@gradify/shared';
import { Logger } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import {
  DeadlineScheduler,
  type Finalizer,
  type LiveEnder,
  type WindowCloser,
} from './deadlineScheduler';

const SWEEP_MS = 1_000;
const RETRY_MS = 3_000;

type RawCall = [TemplateStringsArray, ...unknown[]];
const isCount = ([sql]: RawCall) => sql.join('?').includes('count(*)');
const isLiveSessions = ([sql]: RawCall) => sql.join('?').includes(`mode = 'live'`);

describe('DeadlineScheduler', () => {
  let queryRaw: jest.Mock;
  let closeWindow: jest.Mock<ReturnType<WindowCloser>, Parameters<WindowCloser>>;
  let finalize: jest.Mock<ReturnType<Finalizer>, Parameters<Finalizer>>;
  let endLive: jest.Mock<ReturnType<LiveEnder>, Parameters<LiveEnder>>;
  /** What the boot recovery query for running live sessions finds. */
  let liveSessions: { id: string; due_at: Date }[];
  let scheduler: DeadlineScheduler;
  let logError: jest.SpyInstance;
  /** What the database says is in progress; by default it agrees with the scheduler. */
  let dbOpen: (() => number) | undefined;
  /** The deadline queries (overdue attempts), without the open-attempt counts. */
  const overdueQueries = () =>
    (queryRaw.mock.calls as RawCall[]).filter((call) => !isCount(call) && !isLiveSessions(call));

  beforeEach(() => {
    jest.useFakeTimers();
    logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    dbOpen = undefined;
    liveSessions = [];
    queryRaw = jest.fn((...call: RawCall) =>
      Promise.resolve(
        isCount(call)
          ? [{ count: BigInt(dbOpen ? dbOpen() : scheduler.openAttempts) }]
          : isLiveSessions(call)
            ? liveSessions
            : [],
      ),
    );
    closeWindow = jest.fn().mockResolvedValue(true);
    finalize = jest.fn().mockResolvedValue(undefined);
    const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
    scheduler = new DeadlineScheduler(prisma, { sweepIntervalMs: SWEEP_MS, retryMs: RETRY_MS });
    scheduler.setFinalizer(finalize);
    endLive = jest.fn().mockResolvedValue(undefined);
    scheduler.setLiveEnder(endLive);
    scheduler.setWindowCloser(closeWindow);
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
      expect(closeWindow).not.toHaveBeenCalled();
    });
  });

  describe('window close', () => {
    it('ends the session when its window closes, not before', async () => {
      scheduler.armWindowClose('s', Date.now() + 5_000);

      await jest.advanceTimersByTimeAsync(4_999);
      expect(closeWindow).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);

      expect(closeWindow).toHaveBeenCalledTimes(1);
      expect(closeWindow).toHaveBeenCalledWith('s');
    });

    it('tries again after a failed close, until one succeeds', async () => {
      closeWindow.mockRejectedValueOnce(new Error('asleep')).mockRejectedValueOnce(new Error('no'));
      scheduler.armWindowClose('s', Date.now() + 1_000);

      await jest.advanceTimersByTimeAsync(1_000 + RETRY_MS - 1);
      expect(closeWindow).toHaveBeenCalledTimes(1);
      expect(logError).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: 's' }),
        'Closing the window failed',
      );
      await jest.advanceTimersByTimeAsync(1 + RETRY_MS);
      expect(closeWindow).toHaveBeenCalledTimes(3);
      await jest.advanceTimersByTimeAsync(RETRY_MS * 3);
      expect(closeWindow).toHaveBeenCalledTimes(3);
    });

    it('does not try again when the session had already ended', async () => {
      closeWindow.mockResolvedValue(false);
      scheduler.armWindowClose('s', Date.now());

      await jest.advanceTimersByTimeAsync(RETRY_MS * 3);

      expect(closeWindow).toHaveBeenCalledTimes(1);
    });

    it('drops the retry on stop, even when the close fails after it', async () => {
      let fail: (error: Error) => void = () => undefined;
      closeWindow.mockRejectedValueOnce(new Error('down'));
      closeWindow.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
      scheduler.armWindowClose('waiting', Date.now());
      await jest.advanceTimersByTimeAsync(0);
      scheduler.armWindowClose('running', Date.now());
      await jest.advanceTimersByTimeAsync(0);

      scheduler.stop();
      fail(new Error('down'));
      await jest.advanceTimersByTimeAsync(RETRY_MS * 3);

      expect(closeWindow.mock.calls).toEqual([['waiting'], ['running']]);
    });

    it('drops the timer of a session the teacher ended early', async () => {
      scheduler.armWindowClose('s', Date.now() + 1_000);

      scheduler.sessionEnded('s');
      await jest.advanceTimersByTimeAsync(2_000);

      expect(closeWindow).not.toHaveBeenCalled();
    });

    it('logs instead of throwing when no window closer is registered', async () => {
      const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
      const bare = new DeadlineScheduler(prisma, { sweepIntervalMs: SWEEP_MS });
      bare.armWindowClose('s', Date.now());

      await jest.advanceTimersByTimeAsync(0);

      expect(logError).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: 's' }),
        expect.stringMatching(/No window closer/),
      );
      bare.stop();
    });
  });

  describe('boot recovery that fails', () => {
    it('runs again after a while, then no more', async () => {
      queryRaw.mockRejectedValueOnce(new Error('still waking up'));
      liveSessions = [{ id: 'due', due_at: new Date(Date.now() - 1_000) }];

      scheduler.onApplicationBootstrap();
      await scheduler.whenRecovered();
      expect(logError).toHaveBeenCalledWith(expect.anything(), 'Boot recovery failed');
      expect(endLive).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(RETRY_MS);
      expect(endLive.mock.calls).toEqual([['due']]);
      const queries = queryRaw.mock.calls.length;
      await jest.advanceTimersByTimeAsync(RETRY_MS * 3);
      expect(queryRaw).toHaveBeenCalledTimes(queries);
    });

    it('does not run again after stop', async () => {
      queryRaw.mockRejectedValue(new Error('down'));
      scheduler.onApplicationBootstrap();
      await scheduler.whenRecovered();
      const queries = queryRaw.mock.calls.length;

      scheduler.stop();
      await jest.advanceTimersByTimeAsync(RETRY_MS * 3);

      expect(queryRaw).toHaveBeenCalledTimes(queries);
    });
  });

  describe('live session end (endsAt)', () => {
    it('asks the live ender to end the session when its time comes, not before', async () => {
      scheduler.armSessionEnd('s', Date.now() + 5_000);

      await jest.advanceTimersByTimeAsync(4_999);
      expect(endLive).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);

      expect(endLive.mock.calls).toEqual([['s']]);
    });

    it('keeps one timer per session: a resume arms it again for the later time', async () => {
      scheduler.armSessionEnd('s', Date.now() + 1_000);
      scheduler.armSessionEnd('s', Date.now() + 31_000);

      await jest.advanceTimersByTimeAsync(30_999);
      expect(endLive).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);

      expect(endLive).toHaveBeenCalledTimes(1);
    });

    it('drops the timer of a session that ended another way', async () => {
      scheduler.armSessionEnd('s', Date.now() + 1_000);

      scheduler.sessionEnded('s');
      await jest.advanceTimersByTimeAsync(2_000);

      expect(endLive).not.toHaveBeenCalled();
    });

    it('keeps the attempt timers apart from the session timers', async () => {
      scheduler.armSessionEnd('x', Date.now() + 1_000);
      scheduler.armAttempt('x', Date.now() + 1_000);

      await jest.advanceTimersByTimeAsync(1_000);

      expect(endLive.mock.calls).toEqual([['x']]);
      expect(finalize.mock.calls).toEqual([['x', 'time_up']]);
    });

    it('logs a failed end instead of throwing', async () => {
      endLive.mockRejectedValueOnce(new Error('database asleep'));
      scheduler.armSessionEnd('s', Date.now() + 10);

      await jest.advanceTimersByTimeAsync(10);

      expect(endLive).toHaveBeenCalledTimes(1);
      expect(logError).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: 's' }),
        'Ending the live session failed',
      );
    });

    it('tries again after a failed end, until one succeeds', async () => {
      endLive.mockRejectedValueOnce(new Error('asleep')).mockRejectedValueOnce(new Error('no'));
      scheduler.armSessionEnd('s', Date.now() + 1_000);

      await jest.advanceTimersByTimeAsync(1_000 + RETRY_MS - 1);
      expect(endLive).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1 + RETRY_MS);
      expect(endLive).toHaveBeenCalledTimes(3);
      await jest.advanceTimersByTimeAsync(RETRY_MS * 3);
      expect(endLive).toHaveBeenCalledTimes(3);
    });

    it('drops the retry on stop, even when the end fails after it', async () => {
      let fail: (error: Error) => void = () => undefined;
      endLive.mockRejectedValueOnce(new Error('down'));
      endLive.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
      scheduler.armSessionEnd('waiting', Date.now());
      await jest.advanceTimersByTimeAsync(0);
      scheduler.armSessionEnd('running', Date.now());
      await jest.advanceTimersByTimeAsync(0);

      scheduler.stop();
      fail(new Error('down'));
      await jest.advanceTimersByTimeAsync(RETRY_MS * 3);

      expect(endLive.mock.calls).toEqual([['waiting'], ['running']]);
    });

    it('drops the retry of a session that ended another way', async () => {
      endLive.mockRejectedValueOnce(new Error('down'));
      scheduler.armSessionEnd('s', Date.now());
      await jest.advanceTimersByTimeAsync(0);

      scheduler.sessionEnded('s');
      await jest.advanceTimersByTimeAsync(RETRY_MS * 3);

      expect(endLive).toHaveBeenCalledTimes(1);
    });

    it('does not try again when the session ended while the failing try was running', async () => {
      let fail: (error: Error) => void = () => undefined;
      endLive.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
      scheduler.armSessionEnd('s', Date.now());
      await jest.advanceTimersByTimeAsync(0);

      scheduler.sessionEnded('s');
      fail(new Error('down'));
      await jest.advanceTimersByTimeAsync(RETRY_MS * 3);

      expect(endLive).toHaveBeenCalledTimes(1);
    });

    it('keeps the later time a resume armed while the failing try was running', async () => {
      let fail: (error: Error) => void = () => undefined;
      endLive.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
      scheduler.armSessionEnd('s', Date.now());
      await jest.advanceTimersByTimeAsync(0);

      scheduler.armSessionEnd('s', Date.now() + 60_000);
      fail(new Error('down'));
      await jest.advanceTimersByTimeAsync(59_999);
      expect(endLive).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);

      expect(endLive).toHaveBeenCalledTimes(2);
    });

    it('fires nothing after stop', async () => {
      scheduler.armSessionEnd('s', Date.now() + 1_000);

      scheduler.stop();
      scheduler.armSessionEnd('t', Date.now() + 1_000);
      await jest.advanceTimersByTimeAsync(2_000);

      expect(endLive).not.toHaveBeenCalled();
    });

    it('logs instead of throwing when no live ender is registered', async () => {
      const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
      const bare = new DeadlineScheduler(prisma, { sweepIntervalMs: SWEEP_MS });
      bare.armSessionEnd('s', Date.now());

      await jest.advanceTimersByTimeAsync(0);

      expect(logError).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: 's' }),
        expect.stringMatching(/No live ender/),
      );
      bare.stop();
    });
  });

  describe('boot recovery of live sessions', () => {
    it('arms the end of running live sessions and ends the ones already due at once', async () => {
      liveSessions = [
        { id: 'due', due_at: new Date(Date.now() - 1_000) },
        { id: 'later', due_at: new Date(Date.now() + 10_000) },
      ];

      scheduler.onApplicationBootstrap();
      await scheduler.whenRecovered();

      expect(endLive.mock.calls).toEqual([['due']]);
      await jest.advanceTimersByTimeAsync(10_000);
      expect(endLive.mock.calls).toEqual([['due'], ['later']]);
    });

    it('tries again when ending one that was already due fails', async () => {
      liveSessions = [{ id: 'due', due_at: new Date(Date.now() - 1_000) }];
      endLive.mockRejectedValueOnce(new Error('database asleep'));

      scheduler.onApplicationBootstrap();
      await scheduler.whenRecovered();
      await jest.advanceTimersByTimeAsync(RETRY_MS - 1);
      expect(endLive).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1 + RETRY_MS * 3);

      expect(endLive.mock.calls).toEqual([['due'], ['due']]);
    });

    it('asks only for running live sessions that are not paused (their clock stands still)', async () => {
      scheduler.onApplicationBootstrap();
      await scheduler.whenRecovered();

      const query = (queryRaw.mock.calls as RawCall[]).find(isLiveSessions);
      expect(query).toBeDefined();
      const sql = (query as RawCall)[0].join('?');
      expect(sql).toMatch(/state = 'running'/);
      expect(sql).toMatch(/paused_at IS NULL/);
      expect(sql).toMatch(/ends_at IS NOT NULL/);
    });
  });

  describe('a batch of attempts', () => {
    it('counts every attempt a live start opened, and sweeps while any is open', () => {
      scheduler.attemptsOpened(3);

      expect(scheduler.openAttempts).toBe(3);
      expect(scheduler.isSweeping()).toBe(true);
      scheduler.attemptClosed();
      scheduler.attemptClosed();
      expect(scheduler.isSweeping()).toBe(true);
      scheduler.attemptClosed();
      expect(scheduler.isSweeping()).toBe(false);
    });

    it('starts nothing for an empty batch', () => {
      scheduler.attemptsOpened(0);

      expect(scheduler.openAttempts).toBe(0);
      expect(scheduler.isSweeping()).toBe(false);
    });
  });

  describe('a timer that fires early by the scheduler clock', () => {
    // Node may run a timer a millisecond before Date.now() reaches its due time. Fired then,
    // the close finds `closes_at <= now` false and nothing would ever try again.
    let lag: number;
    let early: DeadlineScheduler;
    beforeEach(() => {
      lag = 0;
      const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
      early = new DeadlineScheduler(prisma, {
        sweepIntervalMs: SWEEP_MS,
        now: () => Date.now() - lag,
      });
      early.setFinalizer(finalize);
      early.setWindowCloser(closeWindow);
    });
    afterEach(() => early.stop());

    it('waits out the rest before closing the window', async () => {
      early.armWindowClose('s', Date.now() + 5_000);
      lag = 1;

      await jest.advanceTimersByTimeAsync(5_000);
      expect(closeWindow).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(closeWindow).toHaveBeenCalledTimes(1);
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

  describe('shutdown', () => {
    /** A promise and the function that settles it. */
    const pending = () => {
      let finish = () => {};
      const promise = new Promise<void>((resolve) => (finish = resolve));
      return { promise, finish };
    };

    it('waits for work that running work starts, then resolves', async () => {
      const close = pending();
      const email = pending();
      closeWindow.mockImplementation(async () => {
        await close.promise;
        void scheduler.track(email.promise);
        return true;
      });
      scheduler.armWindowClose('s', Date.now());
      await jest.advanceTimersByTimeAsync(0);
      let down = false;
      const shutdown = scheduler.beforeApplicationShutdown().then(() => (down = true));

      close.finish();
      await jest.advanceTimersByTimeAsync(0);
      expect(closeWindow).toHaveBeenCalledTimes(1);
      expect(down).toBe(false);

      email.finish();
      await shutdown;
      expect(down).toBe(true);
    });

    it('resolves when tracked work fails, and when there is none', async () => {
      scheduler.track(Promise.reject(new Error('down'))).catch(() => undefined);

      await expect(scheduler.beforeApplicationShutdown()).resolves.toBeUndefined();
      await expect(scheduler.beforeApplicationShutdown()).resolves.toBeUndefined();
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
