import { Inject, Injectable, type OnApplicationShutdown, Optional } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { userPrefixes } from '../../lib/storage/keys';
import { STORAGE_TOKEN, type StorageService } from '../../lib/storage/storage.service';

/** Waits before each retry: 3 tries in all. */
export const STORAGE_PURGE_RETRY_DELAYS_MS = Symbol('STORAGE_PURGE_RETRY_DELAYS_MS');
const DEFAULT_RETRY_DELAYS_MS = [2_000, 8_000];

/**
 * Deletes a teacher's files from B2 after their account is deleted: every version of every
 * object under their prefixes, since a plain delete only hides a file (CLAUDE.md,
 * docs/SECURITY.md › Privacy).
 */
@Injectable()
export class StorageCleanup implements OnApplicationShutdown {
  private readonly pending = new Set<Promise<boolean>>();

  constructor(
    @Inject(STORAGE_TOKEN) private readonly storage: StorageService,
    private readonly logger: PinoLogger,
    @Optional()
    @Inject(STORAGE_PURGE_RETRY_DELAYS_MS)
    private readonly retryDelaysMs: readonly number[] = DEFAULT_RETRY_DELAYS_MS,
  ) {
    this.logger.setContext(StorageCleanup.name);
  }

  /**
   * Starts the purge once the current request has moved on, and returns at once: the account is
   * already gone, so a storage outage must not fail the deletion. A final failure is logged.
   * TODO(later): a durable job that retries until it succeeds, once a queue exists.
   */
  scheduleUserPurge(userId: string): Promise<void> {
    const run = new Promise<void>((resolve) => setImmediate(resolve)).then(() =>
      this.purgeUser(userId),
    );
    this.pending.add(run);
    void run.finally(() => this.pending.delete(run));
    return Promise.resolve();
  }

  /** True once every version is deleted. Never throws. */
  async purgeUser(userId: string): Promise<boolean> {
    if (!this.storage.configured) {
      this.logger.warn({ userId }, 'Storage is not configured, so no files were deleted');
      return false;
    }
    for (let attempt = 1; ; attempt++) {
      try {
        let deleted = 0;
        for (const prefix of userPrefixes(userId)) {
          deleted += await this.storage.deletePrefixAllVersions(prefix);
        }
        this.logger.info({ userId, deleted }, 'Deleted the files of a deleted account');
        return true;
      } catch (error) {
        const delay = this.retryDelaysMs[attempt - 1];
        if (delay === undefined) {
          this.logger.error(
            { err: error, userId, attempts: attempt },
            'Could not delete the files of a deleted account',
          );
          return false;
        }
        this.logger.warn({ err: error, userId, attempt }, 'File purge failed; retrying');
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  /** Resolves when every purge started so far has finished. */
  async idle(): Promise<void> {
    await Promise.allSettled([...this.pending]);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.idle();
  }
}
