import { Injectable, Logger } from '@nestjs/common';

/**
 * The import job queue (docs/ARCHITECTURE.md › Background work). `import_jobs` is the queue;
 * `wake()` asks the runner to claim the oldest queued job. Behind an interface, so BullMQ can
 * replace it when the API scales out.
 */
export interface JobQueue {
  /** Called after a job is committed as `queued`. Never throws and never waits. */
  wake(): void;
}

export const JOB_QUEUE = Symbol('JOB_QUEUE');

/**
 * Until the import worker exists, jobs stay `queued` and waking only logs.
 * TODO(phase 4, worker step): the JobRunner claim loop replaces this.
 */
@Injectable()
export class LoggingJobQueue implements JobQueue {
  private readonly logger = new Logger('JobQueue');

  wake(): void {
    this.logger.log('An import job is queued; the runner is not built yet');
  }
}
