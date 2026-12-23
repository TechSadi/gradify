import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import { AnalyticsService } from './analytics.service';

const REBUILD_MS = 1_000;

describe('AnalyticsService.scheduleRebuild', () => {
  let service: AnalyticsService;
  let compute: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    service = new AnalyticsService({} as PrismaService, { rebuildMs: REBUILD_MS });
    compute = jest.spyOn(service, 'compute').mockResolvedValue(null);
  });
  afterEach(async () => {
    await service.onModuleDestroy();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('rebuilds a session once for every change within the interval', async () => {
    for (let i = 0; i < 38; i++) service.scheduleRebuild('s1');
    service.scheduleRebuild('s2');

    await jest.advanceTimersByTimeAsync(REBUILD_MS - 1);
    expect(compute).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    expect(compute).toHaveBeenCalledTimes(2);
    expect(compute).toHaveBeenCalledWith('s1');
    expect(compute).toHaveBeenCalledWith('s2');
    expect(service.pendingSessions()).toBe(0);
  });

  it('rebuilds again after a change that arrives during a rebuild', async () => {
    let finish: () => void = () => undefined;
    compute.mockImplementationOnce(
      () =>
        new Promise<null>((resolve) => {
          finish = () => resolve(null);
        }),
    );
    service.scheduleRebuild('s1');
    await jest.advanceTimersByTimeAsync(REBUILD_MS);
    expect(compute).toHaveBeenCalledTimes(1);

    service.scheduleRebuild('s1');
    service.scheduleRebuild('s1');
    finish();
    await jest.advanceTimersByTimeAsync(REBUILD_MS);

    expect(compute).toHaveBeenCalledTimes(2);
    expect(service.pendingSessions()).toBe(0);
  });

  it('logs a failed rebuild instead of throwing, and forgets the session', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    compute.mockRejectedValueOnce(new Error('database down'));

    service.scheduleRebuild('s1');
    await jest.advanceTimersByTimeAsync(REBUILD_MS);

    expect(error).toHaveBeenCalled();
    expect(service.pendingSessions()).toBe(0);
  });

  it('settles at once when nothing is due, and after the rebuild otherwise', async () => {
    await expect(service.settled()).resolves.toBeUndefined();

    service.scheduleRebuild('s1');
    const settled = service.settled();
    await jest.advanceTimersByTimeAsync(REBUILD_MS);

    await expect(settled).resolves.toBeUndefined();
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it('leaves no timer running once stopped', async () => {
    service.scheduleRebuild('s1');
    await service.onModuleDestroy();
    service.scheduleRebuild('s2');

    await jest.advanceTimersByTimeAsync(REBUILD_MS * 2);

    expect(compute).not.toHaveBeenCalled();
    expect(service.pendingSessions()).toBe(0);
  });
});
