import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type CreateImportRequest,
  IMPORT_CLAIM_WINDOW_MS,
  IMPORT_EXTENSIONS,
  IMPORT_MAX_BYTES,
  IMPORT_RATE_LIMIT,
  IMPORT_UPLOAD_URL_RATE_LIMIT,
  IMPORT_UNCLAIMED_DELETE_AFTER_MS,
  importContentTypeOf,
  type ImportJobView,
  type ImportUploadUrlRequest,
  type ImportUploadUrlResponse,
} from '@gradify/shared';
import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AppError } from '../../common/errors/appError';
import { refuseIfOver } from '../../common/guards/rateLimit.guard';
import { uuidv7, uuidv7Time } from '../../lib/ids';
import { RATE_LIMIT_STORE, type RateLimitStore, rateLimitKey } from '../../lib/redis';
import {
  importOriginalKey,
  type ImportKeyParts,
  importUserPrefix,
  parseImportKey,
} from '../../lib/storage/keys';
import {
  STORAGE_TOKEN,
  type StorageService,
  StorageTooLargeError,
} from '../../lib/storage/storage.service';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import { JOB_QUEUE, type JobQueue } from '../jobs/jobQueue';
import { LimitsService } from '../limits/limits.service';
import { UNKEPT_DRAFTS } from './draftMerge';
import { inspectFile } from './inspect';
import { IMPORT_JOB_SELECT, LISTED_DRAFTS, toImportJobView } from './imports.serializer';

/**
 * The upload half of the import (docs/ARCHITECTURE.md › Import and OCR pipeline): a presigned
 * PUT straight to B2, then a check of what arrived before it becomes a queued job. A file that
 * fails the check is deleted, every version of it (docs/SECURITY.md › File uploads).
 */
@Injectable()
export class ImportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: LimitsService,
    @Inject(STORAGE_TOKEN) private readonly storage: StorageService,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(ImportsService.name);
  }

  async createUploadUrl(
    ownerId: string,
    input: ImportUploadUrlRequest,
  ): Promise<ImportUploadUrlResponse> {
    const { max, windowMs } = IMPORT_UPLOAD_URL_RATE_LIMIT;
    refuseIfOver(await this.store.hit(rateLimitKey('import-upload', ownerId), max, windowMs));
    await this.assertExamOwned(this.prisma, ownerId, input.examId);
    await this.limits.check(ownerId, 'uploadMaxBytes', input.size);
    // Uploads not yet imported hold space too, until they become a job or are deleted.
    const unclaimed = await this.sweepUnclaimed(ownerId);
    await this.limits.check(ownerId, 'storageBytes', input.size + unclaimed);

    // The upload id becomes the job id, so the key reads imports/<userId>/<jobId>/original.<ext>.
    const key = importOriginalKey(ownerId, uuidv7(), IMPORT_EXTENSIONS[input.contentType]);
    const put = await this.storage.presignPut(key, input.contentType, input.size);
    return { key, url: put.url, headers: put.headers, expiresAt: put.expiresAt.toISOString() };
  }

  async create(ownerId: string, input: CreateImportRequest): Promise<ImportJobView> {
    await this.countRequest(ownerId);
    const parts = parseImportKey(input.key);
    // Someone else's key: refused before anything touches the file, which isn't ours to delete.
    if (!parts || parts.userId !== ownerId) throw new AppError('NOT_FOUND');
    await this.assertExamOwned(this.prisma, ownerId, input.examId);
    if (importContentTypeOf(input.name) !== parts.contentType) {
      throw fieldError('name', 'The file name doesn’t match the uploaded file.');
    }
    const used = await this.prisma.importJob.findFirst({
      where: { OR: [{ fileKey: input.key }, { id: parts.uploadId }] },
      select: { id: true },
    });
    // Deleting here would remove the file of the job that already has it.
    if (used) throw fieldError('key', 'This file was already imported.');

    // Past the window a sweep may delete the file at any moment: refused, and deleted now.
    const madeAt = uuidv7Time(parts.uploadId);
    if (madeAt === null || Date.now() - madeAt > IMPORT_CLAIM_WINDOW_MS) {
      this.logger.warn({ userId: ownerId, reason: 'expired upload' }, 'Refused an uploaded file');
      await this.storage.deleteAllVersions(input.key);
      throw new AppError('IMPORT_FILE_INVALID');
    }

    const checked = await this.checkUpload(ownerId, input.key, parts);

    let job;
    try {
      job = await this.prisma.transaction(async (tx) => {
        await this.assertExamOwned(tx, ownerId, input.examId);
        await this.limits.check(ownerId, 'storageBytes', checked.size, tx);
        const created = await tx.importJob.create({
          data: {
            id: parts.uploadId,
            ownerId,
            examId: input.examId,
            fileKey: input.key,
            fileName: input.name,
            fileHash: checked.sha256,
            fileSize: checked.size,
            mime: checked.mime,
            status: 'queued',
          },
          select: IMPORT_JOB_SELECT,
        });
        await this.limits.consume(tx, ownerId, 'storageBytes', checked.size);
        return created;
      });
    } catch (error) {
      // No job holds the file, so it would sit in storage uncounted. Unless another request just
      // made a job with this key or id: the file is that job's now.
      if (!isUniqueViolation(error)) {
        await this.storage.deleteAllVersions(input.key).catch((deleteError: unknown) => {
          this.logger.error(
            { err: deleteError, userId: ownerId },
            'Could not delete an upload whose job was not saved',
          );
        });
      }
      throw error;
    }

    this.queue.wake();
    return toImportJobView(job);
  }

  async get(ownerId: string, id: string): Promise<ImportJobView> {
    const job = await this.prisma.importJob.findFirst({
      where: { id, ownerId, exam: { ownerId } },
      select: IMPORT_JOB_SELECT,
    });
    if (!job) throw new AppError('NOT_FOUND');
    const listed = { jobId: id, ...LISTED_DRAFTS };
    const [draftCount, needsAttention, approvedCount] = await Promise.all([
      this.prisma.importDraft.count({ where: listed }),
      this.prisma.importDraft.count({ where: { ...listed, NOT: { flags: { isEmpty: true } } } }),
      this.prisma.importDraft.count({ where: { jobId: id, status: 'approved' } }),
    ]);
    return toImportJobView(job, { draftCount, needsAttention, approvedCount });
  }

  /**
   * A failed job goes back to the queue, once (docs/ARCHITECTURE.md › Import and OCR pipeline):
   * the same upload, a fresh run. Drafts the teacher approved or edited stay (the next run skips
   * the questions they already hold); the rest go.
   */
  async retry(ownerId: string, id: string): Promise<ImportJobView> {
    await this.countRequest(ownerId);
    const owned = await this.prisma.importJob.findFirst({
      where: { id, ownerId },
      select: { id: true },
    });
    if (!owned) throw new AppError('NOT_FOUND');

    await this.prisma.transaction(async (tx) => {
      const { count } = await tx.importJob.updateMany({
        where: { id, ownerId, status: 'failed', retriedAt: null },
        data: {
          status: 'queued',
          retriedAt: new Date(),
          attempts: 0,
          error: null,
          stage: null,
          progress: 0,
          pageCount: null,
          ocrPages: 0,
          pageSizes: Prisma.DbNull,
          scannedPages: [],
          skippedPages: [],
          startedAt: null,
          finishedAt: null,
        },
      });
      if (count === 0) throw new AppError('IMPORT_NOT_RETRYABLE');
      await tx.importDraft.deleteMany({ where: { jobId: id, ...UNKEPT_DRAFTS } });
    });

    this.queue.wake();
    return this.get(ownerId, id);
  }

  /**
   * Size from HEAD, then the file itself in a temp dir: magic bytes, ZIP structure, SHA-256.
   * Anything that fails is deleted before IMPORT_FILE_INVALID.
   */
  private async checkUpload(ownerId: string, key: string, parts: ImportKeyParts) {
    const invalid = async (reason: string): Promise<never> => {
      this.logger.warn({ userId: ownerId, reason, security: true }, 'Refused an uploaded file');
      await this.storage.deleteAllVersions(key);
      throw new AppError('IMPORT_FILE_INVALID');
    };

    const info = await this.storage.head(key);
    if (!info) return invalid('no uploaded object');
    if (info.size < 1 || info.size > IMPORT_MAX_BYTES) return invalid(`size ${info.size}`);
    try {
      await this.limits.check(ownerId, 'uploadMaxBytes', info.size);
    } catch (error) {
      await this.storage.deleteAllVersions(key);
      throw error;
    }

    const dir = await mkdtemp(join(tmpdir(), 'gradify-import-'));
    try {
      const path = join(dir, 'upload');
      try {
        await this.storage.download(key, path, IMPORT_MAX_BYTES);
      } catch (error) {
        if (error instanceof StorageTooLargeError) return invalid('grew past the limit');
        throw error;
      }
      const result = await inspectFile(path, parts.contentType);
      if (!result.ok) return invalid(result.reason);
      return result;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /**
   * The teacher's uploads that never became a job: those older than
   * IMPORT_UNCLAIMED_DELETE_AFTER_MS are deleted, every version; returns the bytes of the rest.
   * Runs on each upload URL, so there is no timer (CLAUDE.md, free-tier rules) and at most one
   * hour of uploads is ever unclaimed.
   */
  private async sweepUnclaimed(ownerId: string): Promise<number> {
    const originals = (await this.storage.list(importUserPrefix(ownerId))).flatMap((object) => {
      const parts = parseImportKey(object.key);
      return parts && parts.userId === ownerId ? [{ ...object, uploadId: parts.uploadId }] : [];
    });
    if (originals.length === 0) return 0;
    const jobs = await this.prisma.importJob.findMany({
      where: { id: { in: originals.map((o) => o.uploadId) } },
      select: { id: true },
    });
    const claimed = new Set(jobs.map((job) => job.id));
    const now = Date.now();
    let pending = 0;
    for (const original of originals) {
      if (claimed.has(original.uploadId)) continue;
      const madeAt = uuidv7Time(original.uploadId);
      if (madeAt !== null && now - madeAt <= IMPORT_UNCLAIMED_DELETE_AFTER_MS) {
        pending += original.size;
        continue;
      }
      await this.storage.deleteAllVersions(original.key);
      this.logger.info({ userId: ownerId }, 'Deleted an upload that never became an import');
    }
    return pending;
  }

  /** Create and retry share one bucket: 10 imports an hour per teacher. Upload URLs count apart. */
  private async countRequest(ownerId: string): Promise<void> {
    const { max, windowMs } = IMPORT_RATE_LIMIT;
    refuseIfOver(await this.store.hit(rateLimitKey('imports', ownerId), max, windowMs));
  }

  private async assertExamOwned(db: Tx, ownerId: string, examId: string): Promise<void> {
    const exam = await db.exam.findFirst({ where: { id: examId, ownerId }, select: { id: true } });
    if (!exam) throw new AppError('NOT_FOUND');
  }
}

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

const fieldError = (path: string, message: string) =>
  new AppError('VALIDATION_ERROR', { details: [{ path, message }] });
