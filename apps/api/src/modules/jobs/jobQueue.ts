/**
 * The import job queue (docs/ARCHITECTURE.md › Background work). `import_jobs` is the queue;
 * `wake()` asks the runner to claim the oldest queued job. Behind an interface, so BullMQ can
 * replace it when the API scales out. JobRunner implements it.
 */
export interface JobQueue {
  /** Called after a job is committed as `queued`. Never throws and never waits. */
  wake(): void;
}

export const JOB_QUEUE = Symbol('JOB_QUEUE');
