import { Inject, Injectable, type OnApplicationShutdown, Optional } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { importJobPrefix, userPrefixes } from '../../lib/storage/keys';
import { STORAGE_TOKEN, type StorageService } from '../../lib/storage/storage.service';

/** Waits before each retry: 3 tries in all. */
export const STORAGE_PURGE_RETRY_DELAYS_MS = Symbol('STORAGE_PURGE_RETRY_DELAYS_MS');
const DEFAULT_RETRY_DELAYS_MS = [2_000, 8_000];

/**
 * Deletes files from B2 once the rows that held them are gone: a teacher's after their account
 * is deleted, an exam's imports after the exam is. Every version of every object under the
 * prefixes, since a plain delete only hides a file (CLAUDE.md, docs/SECURITY.md › Privacy).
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
    this.schedule(() => this.purgeUser(userId));
    return Promise.resolve();
  }

  /** True once every version is deleted. Never throws. */
  purgeUser(userId: string): Promise<boolean> {
    return this.purge(userPrefixes(userId), { userId }, 'the files of a deleted account');
  }

  /**
   * The same for the import files (originals and page images) of a deleted exam's jobs, started
   * after the commit and never waited on by the request.
   */
  scheduleImportPurge(userId: string, jobIds: readonly string[]): void {
    if (jobIds.length === 0) return;
    const prefixes = jobIds.map((jobId) => importJobPrefix(userId, jobId));
    this.schedule(() => this.purge(prefixes, { userId }, 'the import files of a deleted exam'));
  }

  private schedule(work: () => Promise<boolean>): void {
    const run = new Promise<void>((resolve) => setImmediate(resolve)).then(work);
    this.pending.add(run);
    void run.finally(() => this.pending.delete(run));
  }

  private async purge(
    prefixes: readonly string[],
    context: { userId: string },
    what: string,
  ): Promise<boolean> {
    if (!this.storage.configured) {
      this.logger.warn(context, `Storage is not configured, so ${what} were not deleted`);
      return false;
    }
    for (let attempt = 1; ; attempt++) {
      try {
        let deleted = 0;
        for (const prefix of prefixes) {
          deleted += await this.storage.deletePrefixAllVersions(prefix);
        }
        this.logger.info({ ...context, deleted }, `Deleted ${what}`);
        return true;
      } catch (error) {
        const delay = this.retryDelaysMs[attempt - 1];
        if (delay === undefined) {
          this.logger.error(
            { err: error, ...context, attempts: attempt },
            `Could not delete ${what}`,
          );
          return false;
        }
        this.logger.warn({ err: error, ...context, attempt }, 'File purge failed; retrying');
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
