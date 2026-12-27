import { EventEmitter } from 'node:events';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { of } from 'rxjs';
import { reportError } from '../../lib/sentry';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuditService } from '../audit/audit.service';
import { HealthController } from '../health/health.controller';
import { ActivityInterceptor } from './activity.interceptor';
import { type MaintenanceOptions, MaintenanceService, monthsBefore } from './maintenance.service';

jest.mock('../../lib/sentry', () => ({ reportError: jest.fn() }));

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** Tokens, codes, resets, history, audit rows. */
const STEPS = 5;

describe('MaintenanceService', () => {
  /** One call per step, whether it runs in transaction() or purge(). */
  let step: jest.Mock<Promise<unknown>, []>;
  let service: MaintenanceService;
  let logError: jest.SpyInstance;

  const create = (options?: MaintenanceOptions) => {
    const tx = { $executeRaw: () => Promise.resolve(0) };
    const run = async (work: (client: typeof tx) => Promise<number>) => {
      await step();
      return work(tx);
    };
    const prisma = { transaction: run, purge: run } as unknown as PrismaService;
    const audit = { deleteBefore: () => Promise.resolve(0) } as unknown as AuditService;
    return new MaintenanceService(prisma, audit, options);
  };
  const boot = async () => {
    service.onApplicationBootstrap();
    await service.whenIdle();
  };
  const runs = () => step.mock.calls.length / STEPS;

  beforeEach(() => {
    jest.useFakeTimers();
    logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    step = jest.fn<Promise<unknown>, []>().mockResolvedValue(undefined);
    service = create();
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('runs once on boot, without making the start wait', async () => {
    let release = () => {};
    step.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));

    expect(service.onApplicationBootstrap()).toBeUndefined();
    expect(step).toHaveBeenCalledTimes(1);
    release();
    await service.whenIdle();
    expect(runs()).toBe(1);
  });

  it('does nothing for days without activity, and leaves no timer behind', async () => {
    await boot();
    expect(jest.getTimerCount()).toBe(0);

    await jest.advanceTimersByTimeAsync(5 * DAY_MS);
    expect(runs()).toBe(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('runs once on the first activity after 6 hours, and not before', async () => {
    await boot();

    await jest.advanceTimersByTimeAsync(6 * HOUR_MS - 1);
    service.noteActivity();
    await service.whenIdle();
    expect(runs()).toBe(1);

    await jest.advanceTimersByTimeAsync(1);
    service.noteActivity();
    await service.whenIdle();
    service.noteActivity();
    await service.whenIdle();
    expect(runs()).toBe(2);

    await jest.advanceTimersByTimeAsync(6 * HOUR_MS);
    service.noteActivity();
    await service.whenIdle();
    expect(runs()).toBe(3);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('never overlaps runs, not even when one takes longer than the interval', async () => {
    let release = () => {};
    step.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
    service.onApplicationBootstrap();

    await jest.advanceTimersByTimeAsync(7 * HOUR_MS);
    service.noteActivity();
    service.noteActivity();
    expect(step).toHaveBeenCalledTimes(1);

    release();
    await service.whenIdle();
    expect(runs()).toBe(1);
  });

  it('logs and reports a failed step, still runs the others, and tries again after 15 minutes', async () => {
    const failure = new Error('The database is asleep');
    step.mockRejectedValueOnce(failure);

    await boot();
    expect(step).toHaveBeenCalledTimes(STEPS);
    expect(logError).toHaveBeenCalledTimes(1);
    expect(logError).toHaveBeenCalledWith(
      { err: failure, step: 'refreshTokens' },
      expect.any(String),
    );
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(failure, { method: 'job', route: 'maintenance' });

    // The retry waits for activity too.
    await jest.advanceTimersByTimeAsync(15 * MINUTE_MS - 1);
    service.noteActivity();
    await service.whenIdle();
    expect(runs()).toBe(1);
    expect(jest.getTimerCount()).toBe(0);

    await jest.advanceTimersByTimeAsync(1);
    service.noteActivity();
    await service.whenIdle();
    expect(runs()).toBe(2);

    // It worked, so the next one is 6 hours away again.
    await jest.advanceTimersByTimeAsync(6 * HOUR_MS - 1);
    service.noteActivity();
    await service.whenIdle();
    expect(runs()).toBe(2);
  });

  it('waits for the current step on shutdown and starts no other', async () => {
    let release = () => {};
    step.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
    service.onApplicationBootstrap();

    let stopped = false;
    const shutdown = service.beforeApplicationShutdown().then(() => (stopped = true));
    await jest.advanceTimersByTimeAsync(1_000);
    expect(stopped).toBe(false);

    release();
    await shutdown;
    expect(step).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(DAY_MS);
    service.noteActivity();
    await service.whenIdle();
    expect(step).toHaveBeenCalledTimes(1);
  });

  it('runs nothing when it is off', async () => {
    service = create({ enabled: false });
    await boot();
    await jest.advanceTimersByTimeAsync(DAY_MS);
    service.noteActivity();
    await service.whenIdle();
    expect(step).not.toHaveBeenCalled();
  });
});

describe('monthsBefore', () => {
  it.each([
    ['2026-12-27T10:20:30.400Z', 12, '2025-12-27T10:20:30.400Z'],
    ['2028-02-29T00:00:00.000Z', 12, '2027-02-28T00:00:00.000Z'],
    ['2028-02-29T00:00:00.000Z', 48, '2024-02-29T00:00:00.000Z'],
    ['2026-03-31T23:59:59.999Z', 1, '2026-02-28T23:59:59.999Z'],
    ['2026-01-31T12:00:00.000Z', 2, '2025-11-30T12:00:00.000Z'],
  ])('%s less %i months is %s', (from, months, expected) => {
    expect(monthsBefore(new Date(from), months).toISOString()).toBe(expected);
  });
});

describe('ActivityInterceptor', () => {
  const noteActivity = jest.fn();
  const interceptor = new ActivityInterceptor({ noteActivity } as unknown as MaintenanceService);
  const next: CallHandler = { handle: () => of('body') };
  class OtherController {}

  const context = (type: string, controller: unknown, response: EventEmitter) =>
    ({
      getType: () => type,
      getClass: () => controller,
      switchToHttp: () => ({ getResponse: () => response }),
    }) as unknown as ExecutionContext;

  beforeEach(() => noteActivity.mockClear());

  it('notes a request once its response is finished', () => {
    const response = new EventEmitter();
    interceptor.intercept(context('http', OtherController, response), next);
    expect(noteActivity).not.toHaveBeenCalled();

    response.emit('finish');
    expect(noteActivity).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['health checks', 'http', HealthController],
    ['anything but HTTP', 'ws', OtherController],
  ])('ignores %s', (_name, type, controller) => {
    const response = new EventEmitter();
    interceptor.intercept(context(type, controller, response), next);
    response.emit('finish');
    expect(noteActivity).not.toHaveBeenCalled();
  });
});
