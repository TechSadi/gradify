import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  IMPORT_MAX_BYTES,
  IMPORT_PROGRESS_INTERVAL_MS,
  IMPORT_STUCK_AFTER_MS,
  type ImportDraft,
  type ImportJobErrorCode,
  type ImportStage,
  MAX_TIMEOUT_MS,
  SWEEP_INTERVAL_MS,
} from '@gradify/shared';
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  Optional,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  type ImportDoneLine,
  type ImportPartialLine,
  ImportProcessError,
  type ImportProgressLine,
} from '../../lib/importProcess';
import { reportError } from '../../lib/sentry';
import {
  STORAGE_TOKEN,
  type StorageService,
  StorageTooLargeError,
} from '../../lib/storage/storage.service';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import { SocketHub } from '../../realtime/socketHub';
import { EmailService } from '../email/email.service';
import { mergeIncoming, UNKEPT_DRAFTS } from '../imports/draftMerge';
import { sha256 } from '../imports/inspect';
import { LimitsService } from '../limits/limits.service';
import type { JobQueue } from './jobQueue';

/** Options, a provider so tests can shorten the timings. */
export const JOB_RUNNER_OPTIONS = Symbol('JOB_RUNNER_OPTIONS');
export interface JobRunnerOptions {
  /** Off only in tests that run the app without a database. */
  bootRecovery?: boolean;
  /** A `processing` job older than this at boot is stuck. */
  stuckAfterMs?: number;
  /** import:progress and progress writes, at most once per this per job. */
  progressIntervalMs?: number;
  /** How long a failed boot recovery waits before it is tried again. */
  retryMs?: number;
  /** The waits before each new try of a job's final write (review or failed). */
  writeRetryDelaysMs?: readonly number[];
  /** Epoch milliseconds. */
  now?: () => number;
}

/** One run of the worker, as the runner asks for it. */
export interface ImportRun {
  jobId: string;
  /** The downloaded upload, inside `tempDir`. */
  inputPath: string;
  /** A fresh directory for this run; removed afterwards. */
  tempDir: string;
  /** The OCR pages the owner has left this month. */
  maxOcrPages: number;
  /** Aborts on shutdown. */
  signal: AbortSignal;
  onProgress: (line: ImportProgressLine) => void;
  /** The drafts found so far; only the latest is kept, for a run that fails later. */
  onPartial: (line: ImportPartialLine) => void;
}

/** Runs the worker. Rejects with ImportProcessError. A provider, so tests can swap the process. */
export type ImportProcessRunner = (run: ImportRun) => Promise<ImportDoneLine>;
export const IMPORT_PROCESS = Symbol('IMPORT_PROCESS');

/** A claimed job: the columns the runner needs. */
export interface ClaimedJob {
  id: string;
  ownerId: string;
  examId: string;
  fileKey: string;
  /** What POST /api/imports checked: the worker runs only on a file with this SHA-256. */
  fileHash: string;
}

/** Drafts not removed, and those among them with a flag: what import:done and the email count. */
interface DraftTally {
  draftCount: number;
  needsAttention: number;
}

/** A stuck job is claimed again while below this many claims; after that it fails. */
const MAX_ATTEMPTS = 2;

/** A busy pool refuses a transaction for a few seconds at most: the final write tries 4 times. */
const WRITE_RETRY_DELAYS_MS = [1_000, 2_000, 4_000] as const;

/** The job was deleted (its exam or owner went) while it ran: nothing is left to update. */
class JobGoneError extends Error {}

/**
 * The object is not the file POST /api/imports checked: the presigned PUT still worked for a few
 * minutes after the check, so it was uploaded again. The worker never sees it.
 */
export class UploadChangedError extends Error {
  constructor() {
    super('The upload changed after it was checked');
    this.name = 'UploadChangedError';
  }
}

interface ProgressState {
  lastSentAt: number;
  lastStage: ImportStage | null;
  pending: ImportProgressLine | null;
  timer: NodeJS.Timeout | null;
  pageCount: number | null;
  /** OCR pages seen so far, so the job page can show the OCR row while it runs. */
  scannedPages: Set<number>;
  /** Progress writes, one after the other. */
  writes: Promise<void>;
}

/**
 * The import queue (docs/ARCHITECTURE.md › Background work). `import_jobs` is the queue: `wake()`
 * on enqueue and at boot claims the oldest queued job with FOR UPDATE SKIP LOCKED, runs the
 * worker, and claims again until none is left. One job at a time (memory). No polling: an empty
 * claim ends the loop until the next wake.
 */
@Injectable()
export class JobRunner implements JobQueue, OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('JobRunner');
  private readonly inFlight = new Set<Promise<unknown>>();
  private readonly bootRecovery: boolean;
  private readonly stuckAfterMs: number;
  private readonly progressIntervalMs: number;
  private readonly retryMs: number;
  private readonly writeRetryDelaysMs: readonly number[];
  private readonly now: () => number;
  private loop: Promise<void> | null = null;
  /** A wake arrived while the loop ran: claim once more before stopping. */
  private again = false;
  private stopped = false;
  private current: { jobId: string; controller: AbortController } | null = null;
  private stuckTimer: NodeJS.Timeout | null = null;
  private recoveryRetry: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: LimitsService,
    private readonly hub: SocketHub,
    @Inject(STORAGE_TOKEN) private readonly storage: StorageService,
    @Inject(IMPORT_PROCESS) private readonly runProcess: ImportProcessRunner,
    private readonly email: EmailService,
    @Optional() @Inject(JOB_RUNNER_OPTIONS) options: JobRunnerOptions = {},
  ) {
    this.bootRecovery = options.bootRecovery ?? true;
    this.stuckAfterMs = options.stuckAfterMs ?? IMPORT_STUCK_AFTER_MS;
    this.progressIntervalMs = options.progressIntervalMs ?? IMPORT_PROGRESS_INTERVAL_MS;
    this.retryMs = options.retryMs ?? SWEEP_INTERVAL_MS;
    this.writeRetryDelaysMs = options.writeRetryDelaysMs ?? WRITE_RETRY_DELAYS_MS;
    this.now = options.now ?? (() => Date.now());
  }

  /** Never throws and never waits. */
  wake(): void {
    if (this.stopped) return;
    if (this.loop) {
      this.again = true;
      return;
    }
    this.loop = this.track(this.runLoop());
  }

  /**
   * Boot recovery in the background, so the API starts while the database wakes up: requeues or
   * fails stuck jobs, then wakes. Tried again after `retryMs` when it fails.
   */
  onApplicationBootstrap(): void {
    if (!this.bootRecovery) return;
    void this.track(this.recover());
  }

  /** Before Prisma disconnects: no new work; the running job is killed and queued again. */
  async beforeApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.stuckTimer) clearTimeout(this.stuckTimer);
    if (this.recoveryRetry) clearTimeout(this.recoveryRetry);
    this.stuckTimer = null;
    this.recoveryRetry = null;
    this.current?.controller.abort();
    await this.whenIdle();
  }

  /** Resolves once nothing is running (recovery, the loop, a job's writes). For tests. */
  async whenIdle(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.allSettled([...this.inFlight]);
  }

  /** Claims the oldest queued job, or resolves with null. Concurrent claims get different jobs. */
  async claimNext(): Promise<ClaimedJob | null> {
    const [row] = await this.prisma.$queryRaw<
      { id: string; owner_id: string; exam_id: string; file_key: string; file_hash: string }[]
    >`
      UPDATE import_jobs
         SET status = 'processing', attempts = attempts + 1, started_at = ${new Date(this.now())},
             stage = NULL, progress = 0
       WHERE id = (SELECT id FROM import_jobs WHERE status = 'queued'
                    ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING id, owner_id, exam_id, file_key, file_hash`;
    return row
      ? {
          id: row.id,
          ownerId: row.owner_id,
          examId: row.exam_id,
          fileKey: row.file_key,
          fileHash: row.file_hash,
        }
      : null;
  }

  private async runLoop(): Promise<void> {
    try {
      do {
        this.again = false;
        while (!this.stopped) {
          const job = await this.claimNext();
          if (!job) break;
          await this.process(job);
        }
      } while (this.again && !this.stopped);
    } catch (error) {
      // The database is unreachable: the jobs stay queued until the next wake or boot.
      this.logger.error({ err: error }, 'Claiming an import job failed');
    } finally {
      this.loop = null;
    }
  }

  private async process(job: ClaimedJob): Promise<void> {
    const controller = new AbortController();
    this.current = { jobId: job.id, controller };
    const progress: ProgressState = {
      lastSentAt: 0,
      lastStage: null,
      pending: null,
      timer: null,
      pageCount: null,
      scannedPages: new Set(),
      writes: Promise.resolve(),
    };
    let tempDir: string | null = null;
    let partial: ImportPartialLine | null = null;
    try {
      tempDir = await mkdtemp(join(tmpdir(), 'gradify-job-'));
      const inputPath = join(tempDir, 'input');
      await this.storage.download(job.fileKey, inputPath, IMPORT_MAX_BYTES);
      if ((await sha256(inputPath)) !== job.fileHash) throw new UploadChangedError();
      const maxOcrPages = await this.limits.remaining(
        job.ownerId,
        'ocrPages',
        new Date(this.now()),
      );
      const done = await this.runProcess({
        jobId: job.id,
        inputPath,
        tempDir,
        maxOcrPages,
        signal: controller.signal,
        onProgress: (line) => this.onProgress(job, progress, line),
        onPartial: (line) => {
          partial = line;
        },
      });
      await this.settleProgress(progress);
      await this.complete(job, done);
    } catch (error) {
      await this.settleProgress(progress);
      if (controller.signal.aborted) await this.requeue(job);
      else if (!(error instanceof JobGoneError)) {
        await this.fail(job, error, partial, progress.scannedPages.size);
      }
    } finally {
      this.current = null;
      if (tempDir) await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /**
   * Throttled to one write and one event per `progressIntervalMs`, keeping the latest line; a
   * new stage always goes at once and replaces any held line.
   */
  private onProgress(job: ClaimedJob, state: ProgressState, line: ImportProgressLine): void {
    if (line.pageCount !== undefined) state.pageCount = line.pageCount;
    if (line.stage === 'ocr' && line.page !== undefined) state.scannedPages.add(line.page);

    const now = this.now();
    if (line.stage !== state.lastStage || now - state.lastSentAt >= this.progressIntervalMs) {
      this.clearHeld(state);
      this.send(job, state, line);
      return;
    }
    state.pending = line;
    if (!state.timer) {
      state.timer = setTimeout(
        () => {
          state.timer = null;
          const held = state.pending;
          state.pending = null;
          if (held) this.send(job, state, held);
        },
        Math.max(0, this.progressIntervalMs - (now - state.lastSentAt)),
      );
      state.timer.unref();
    }
  }

  private send(job: ClaimedJob, state: ProgressState, line: ImportProgressLine): void {
    state.lastSentAt = this.now();
    state.lastStage = line.stage;
    const data = {
      stage: line.stage,
      progress: line.progress,
      ...(state.pageCount !== null && { pageCount: state.pageCount }),
      scannedPages: [...state.scannedPages].sort((a, b) => a - b),
    };
    const event = {
      jobId: job.id,
      examId: job.examId,
      stage: line.stage,
      progress: line.progress,
      ...(line.page !== undefined && { page: line.page }),
      ...(line.pageCount !== undefined && { pageCount: line.pageCount }),
    };
    // Written first, so a page that refetches on the event reads the same state.
    state.writes = state.writes.then(async () => {
      try {
        await this.prisma.importJob.updateMany({
          where: { id: job.id, status: 'processing' },
          data,
        });
      } catch (error) {
        this.logger.warn({ err: error, jobId: job.id }, 'Saving import progress failed');
      }
      this.hub.toTeacher(job.ownerId).emit('import:progress', event);
    });
  }

  private clearHeld(state: ProgressState): void {
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
    state.pending = null;
  }

  /** The run is over: a held line is dropped and the writes already started finish. */
  private async settleProgress(state: ProgressState): Promise<void> {
    this.clearHeld(state);
    await state.writes;
  }

  /** Drafts, the job and the OCR pages in one transaction, then import:done and the email. */
  private async complete(job: ClaimedJob, done: ImportDoneLine): Promise<void> {
    const now = new Date(this.now());
    const tally = await this.withRetries(job.id, () =>
      this.prisma.transaction(async (tx) => {
        const updated = await tx.importJob.updateMany({
          where: { id: job.id, status: 'processing' },
          data: {
            status: 'review',
            progress: 100,
            pageCount: done.pageCount,
            pageSizes: done.pageSizes ?? Prisma.DbNull,
            ocrPages: done.ocrPages.length,
            scannedPages: done.scannedPages,
            skippedPages: done.skippedPages,
            error: null,
            finishedAt: now,
          },
        });
        if (updated.count === 0) throw new JobGoneError();
        const counts = await this.storeDrafts(tx, job.id, done.drafts);
        await this.limits.consume(tx, job.ownerId, 'ocrPages', done.ocrPages.length, now);
        return counts;
      }),
    );
    this.hub.toTeacher(job.ownerId).emit('import:done', {
      jobId: job.id,
      examId: job.examId,
      status: 'review',
      draftCount: tally.draftCount,
      needsAttention: tally.needsAttention,
    });
    this.notify(job.id, 'ready', tally.draftCount);
  }

  /**
   * The worker's drafts next to the ones a retry kept (docs/ARCHITECTURE.md › Import and OCR
   * pipeline): anything else left from before goes, drafts the kept ones already hold are
   * skipped, and the new ones are numbered after them.
   */
  private async storeDrafts(tx: Tx, jobId: string, drafts: readonly ImportDraft[]) {
    await tx.importDraft.deleteMany({ where: { jobId, ...UNKEPT_DRAFTS } });
    const kept = await tx.importDraft.findMany({
      where: { jobId },
      select: { page: true, position: true, stem: true },
    });
    const fresh = mergeIncoming(kept, drafts);
    if (fresh.length > 0) {
      await tx.importDraft.createMany({ data: fresh.map((d) => toDraftRow(jobId, d)) });
    }
    return this.tally(tx, jobId);
  }

  private async tally(db: Tx, jobId: string): Promise<DraftTally> {
    const listed = { jobId, status: { not: 'removed' as const } };
    const [draftCount, needsAttention] = await Promise.all([
      db.importDraft.count({ where: listed }),
      db.importDraft.count({ where: { ...listed, NOT: { flags: { isEmpty: true } } } }),
    ]);
    return { draftCount, needsAttention };
  }

  /**
   * The upload is never deleted here: the teacher can retry, and the file is theirs. The drafts
   * of the last partial line are kept in the same transaction, so nothing found is lost, and the
   * pages OCR started are counted against the monthly limit, as a finished run's are.
   */
  private async fail(
    job: ClaimedJob,
    error: unknown,
    partial: ImportPartialLine | null,
    ocrPages: number,
  ): Promise<void> {
    const code = errorCodeFor(error);
    if (error instanceof UploadChangedError) {
      this.logger.warn(
        { jobId: job.id, userId: job.ownerId, security: true },
        'An import file changed after it was checked',
      );
    } else if (error instanceof ImportProcessError) {
      this.logger.warn(
        {
          jobId: job.id,
          reason: error.code,
          ...(error.stderrTail && { stderr: error.stderrTail }),
        },
        'An import job failed',
      );
    } else {
      this.logger.warn({ jobId: job.id, err: error }, 'An import job failed');
    }
    if (shouldReport(error)) {
      reportError(error, { method: 'job', route: 'import', userId: job.ownerId });
    }
    let tally: DraftTally;
    try {
      const now = new Date(this.now());
      const result = await this.withRetries(job.id, () =>
        this.prisma.transaction(async (tx) => {
          const pageSizes = partial?.pageSizes ?? null;
          const updated = await tx.importJob.updateMany({
            where: { id: job.id, status: 'processing' },
            data: {
              status: 'failed',
              error: code,
              finishedAt: now,
              ocrPages,
              ...(pageSizes && { pageSizes, pageCount: pageSizes.length }),
            },
          });
          if (updated.count === 0) return null;
          const counts = await this.storeDrafts(tx, job.id, partial?.drafts ?? []);
          if (ocrPages > 0) await this.limits.consume(tx, job.ownerId, 'ocrPages', ocrPages, now);
          return counts;
        }),
      );
      if (!result) return;
      tally = result;
    } catch (writeError) {
      // Left processing: this process's stuck check requeues or fails it, no restart needed.
      this.logger.error({ err: writeError, jobId: job.id }, 'Could not mark the import job failed');
      this.checkStuckLater();
      return;
    }
    this.emitFailed(job.ownerId, job.id, job.examId, code, tally);
    this.notify(job.id, 'failed', tally.draftCount);
  }

  private emitFailed(
    ownerId: string,
    jobId: string,
    examId: string,
    error: ImportJobErrorCode,
    tally: DraftTally,
  ): void {
    this.hub.toTeacher(ownerId).emit('import:done', {
      jobId,
      examId,
      status: 'failed',
      error,
      ...(tally.draftCount > 0 && {
        draftCount: tally.draftCount,
        needsAttention: tally.needsAttention,
      }),
    });
  }

  /**
   * The import-finished email, after the commit and never waited on by the job, only when the
   * owner has it on. Tracked, so shutdown and tests can wait for it.
   */
  private notify(jobId: string, outcome: 'ready' | 'failed', questionCount: number): void {
    void this.track(
      (async () => {
        try {
          const job = await this.prisma.importJob.findUnique({
            where: { id: jobId },
            select: {
              id: true,
              examId: true,
              fileName: true,
              exam: { select: { title: true } },
              owner: { select: { id: true, email: true, notifyImportFinished: true } },
            },
          });
          if (!job?.owner.notifyImportFinished) return;
          await this.email.sendImportFinished({
            to: job.owner.email,
            userId: job.owner.id,
            outcome,
            questionCount,
            fileName: job.fileName,
            examTitle: job.exam.title,
            examId: job.examId,
            jobId: job.id,
          });
        } catch (error) {
          this.logger.warn({ err: error, jobId }, 'Could not send the import-finished email');
        }
      })(),
    );
  }

  /** Shutdown: back in the queue, and the claim doesn't count, so a deploy costs no attempt. */
  private async requeue(job: ClaimedJob): Promise<void> {
    try {
      await this.prisma.importJob.updateMany({
        where: { id: job.id, status: 'processing' },
        data: {
          status: 'queued',
          attempts: { decrement: 1 },
          stage: null,
          progress: 0,
          startedAt: null,
        },
      });
    } catch (error) {
      this.logger.error({ err: error, jobId: job.id }, 'Requeueing the import job failed');
    }
  }

  /**
   * Stuck jobs (processing for longer than `stuckAfterMs`, left by a process that stopped) go
   * back to the queue while below MAX_ATTEMPTS claims, otherwise fail. A younger processing job
   * may belong to another instance during a deploy: one timer checks again once it would be
   * stuck. Then wakes, which also runs the jobs already queued.
   */
  private async recover(): Promise<void> {
    if (this.stopped) return;
    try {
      const nowMs = this.now();
      const cutoff = new Date(nowMs - this.stuckAfterMs);
      // Never this process's own running job.
      const running = this.current?.jobId ?? null;
      const failed = await this.prisma.$queryRaw<
        { id: string; owner_id: string; exam_id: string }[]
      >`
        UPDATE import_jobs
           SET status = 'failed', error = 'IMPORT_FAILED', finished_at = ${new Date(nowMs)}
         WHERE status = 'processing' AND attempts >= ${MAX_ATTEMPTS}
           AND (started_at IS NULL OR started_at < ${cutoff})
           AND id IS DISTINCT FROM ${running}::uuid
        RETURNING id, owner_id, exam_id`;
      const requeued = await this.prisma.$executeRaw`
        UPDATE import_jobs
           SET status = 'queued', stage = NULL, progress = 0
         WHERE status = 'processing' AND attempts < ${MAX_ATTEMPTS}
           AND (started_at IS NULL OR started_at < ${cutoff})
           AND id IS DISTINCT FROM ${running}::uuid`;
      const [younger] = await this.prisma.$queryRaw<{ started_at: Date | null }[]>`
        SELECT min(started_at) AS started_at FROM import_jobs
         WHERE status = 'processing' AND started_at >= ${cutoff}
           AND id IS DISTINCT FROM ${running}::uuid`;

      for (const job of failed) {
        // The process that ran it is gone, and its partial drafts with it; drafts a retry kept
        // are still there.
        const tally = await this.tally(this.prisma, job.id);
        this.emitFailed(job.owner_id, job.id, job.exam_id, 'IMPORT_FAILED', tally);
        this.notify(job.id, 'failed', tally.draftCount);
      }
      if (failed.length > 0 || requeued > 0) {
        this.logger.log({ failed: failed.length, requeued }, 'Recovered stuck import jobs');
      }
      if (younger?.started_at) {
        this.armStuckCheck(younger.started_at.getTime() + this.stuckAfterMs);
      }
      this.wake();
    } catch (error) {
      this.logger.error({ err: error }, 'Import job recovery failed');
      if (this.stopped) return;
      this.recoveryRetry = setTimeout(() => {
        this.recoveryRetry = null;
        void this.track(this.recover());
      }, this.retryMs);
      this.recoveryRetry.unref();
    }
  }

  /** One timer for the earliest younger job, not polling. */
  /**
   * Runs a job's final write, trying again after each of `writeRetryDelaysMs` when it throws (a
   * full pool refuses to start a transaction for a while). A job that went is not tried again.
   */
  private async withRetries<T>(jobId: string, write: () => Promise<T>): Promise<T> {
    for (const delay of this.writeRetryDelaysMs) {
      try {
        return await write();
      } catch (error) {
        if (error instanceof JobGoneError || this.stopped) throw error;
        this.logger.warn({ err: error, jobId, retryInMs: delay }, 'Saving the import job failed');
        await sleep(delay);
      }
    }
    return write();
  }

  /**
   * A job this process could not settle is stuck once `stuckAfterMs` has passed since now. An
   * armed check is always due sooner, and each check arms the next for younger jobs, so it is
   * kept.
   */
  private checkStuckLater(): void {
    if (!this.stuckTimer) this.armStuckCheck(this.now() + this.stuckAfterMs);
  }

  private armStuckCheck(dueAt: number): void {
    if (this.stopped) return;
    if (this.stuckTimer) clearTimeout(this.stuckTimer);
    // A little past the moment, so the job is past the cutoff when the check runs.
    const delay = Math.min(Math.max(0, dueAt - this.now()) + 50, MAX_TIMEOUT_MS);
    this.stuckTimer = setTimeout(() => {
      this.stuckTimer = null;
      void this.track(this.recover());
    }, delay);
    this.stuckTimer.unref();
  }

  private track<T>(promise: Promise<T>): Promise<T> {
    this.inFlight.add(promise);
    void promise.finally(() => this.inFlight.delete(promise)).catch(() => undefined);
    return promise;
  }
}

/** The worker found the file itself unusable; anything else is a failed run. */
function errorCodeFor(error: unknown): ImportJobErrorCode {
  if (error instanceof StorageTooLargeError || error instanceof UploadChangedError) {
    return 'IMPORT_FILE_INVALID';
  }
  if (
    error instanceof ImportProcessError &&
    (error.code === 'empty' || error.code === 'too_large')
  ) {
    return 'IMPORT_FILE_INVALID';
  }
  return 'IMPORT_FAILED';
}

/** A bad file is the teacher's problem; a crash, a timeout, odd output or our own error is ours. */
function shouldReport(error: unknown): boolean {
  if (!(error instanceof ImportProcessError)) {
    return !(error instanceof StorageTooLargeError || error instanceof UploadChangedError);
  }
  return ['crash', 'timeout', 'invalid_output', 'output_too_large'].includes(error.code);
}

function toDraftRow(jobId: string, draft: ImportDraft): Prisma.ImportDraftCreateManyInput {
  return {
    jobId,
    position: draft.position,
    page: draft.page,
    bbox: draft.bbox ?? Prisma.DbNull,
    rawText: draft.rawText,
    proposedType: draft.proposedType,
    stem: draft.stem,
    options: draft.options,
    proposedCorrect: draft.proposedCorrect ?? Prisma.DbNull,
    confidence: draft.confidence,
    flags: draft.flags,
  };
}
