import type { PinoLogger } from 'nestjs-pino';
import type { StorageService } from '../../lib/storage/storage.service';
import { StorageCleanup } from './storageCleanup';

const USER = '0192f0c4-5b7e-7c3a-9d1e-2f4a6b8c0d1e';

function setup({ failures = 0, configured = true } = {}) {
  let calls = 0;
  const storage = {
    configured,
    deletePrefixAllVersions: jest.fn(async () => {
      calls++;
      if (calls <= failures) throw new Error('B2 is down');
      return 3;
    }),
  };
  const logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const cleanup = new StorageCleanup(
    storage as unknown as StorageService,
    logger as unknown as PinoLogger,
    [1, 1],
  );
  return { cleanup, storage, logger };
}

describe('StorageCleanup', () => {
  it('deletes every version under both of the teacher’s prefixes', async () => {
    const { cleanup, storage, logger } = setup();

    await expect(cleanup.purgeUser(USER)).resolves.toBe(true);

    expect(storage.deletePrefixAllVersions.mock.calls).toEqual([
      [`imports/${USER}/`],
      [`avatars/${USER}/`],
    ]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('deletes every version under each job’s folder of a deleted exam, after the request', async () => {
    const { cleanup, storage } = setup();
    const jobs = ['0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b', '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5c'];

    cleanup.scheduleImportPurge(USER, jobs);
    expect(storage.deletePrefixAllVersions).not.toHaveBeenCalled();
    await cleanup.idle();

    expect(storage.deletePrefixAllVersions.mock.calls).toEqual(
      jobs.map((job) => [`imports/${USER}/${job}/`]),
    );
  });

  it('does nothing for an exam without imports', async () => {
    const { cleanup, storage } = setup();

    cleanup.scheduleImportPurge(USER, []);
    await cleanup.idle();

    expect(storage.deletePrefixAllVersions).not.toHaveBeenCalled();
  });

  it('does not make the request wait, and runs after it', async () => {
    const { cleanup, storage } = setup();

    await cleanup.scheduleUserPurge(USER);
    expect(storage.deletePrefixAllVersions).not.toHaveBeenCalled();

    await cleanup.idle();
    expect(storage.deletePrefixAllVersions).toHaveBeenCalledTimes(2);
  });

  it('tries 3 times in all', async () => {
    const { cleanup, storage, logger } = setup({ failures: 2 });

    await expect(cleanup.purgeUser(USER)).resolves.toBe(true);

    // Failed, failed, then both prefixes.
    expect(storage.deletePrefixAllVersions).toHaveBeenCalledTimes(4);
    expect(logger.warn).toHaveBeenCalledTimes(2);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('logs an error after the third failure and never throws to the caller', async () => {
    const { cleanup, storage, logger } = setup({ failures: 99 });

    await expect(cleanup.scheduleUserPurge(USER)).resolves.toBeUndefined();
    await cleanup.idle();

    expect(storage.deletePrefixAllVersions).toHaveBeenCalledTimes(3);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0]?.[0]).toMatchObject({ userId: USER, attempts: 3 });
  });

  it('skips the purge when storage is not configured', async () => {
    const { cleanup, storage, logger } = setup({ configured: false });

    await expect(cleanup.purgeUser(USER)).resolves.toBe(false);

    expect(storage.deletePrefixAllVersions).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });
});
