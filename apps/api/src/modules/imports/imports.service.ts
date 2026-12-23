import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type CreateImportRequest,
  IMPORT_EXTENSIONS,
  IMPORT_MAX_BYTES,
  IMPORT_RATE_LIMIT,
  importContentTypeOf,
  type ImportJobView,
  type ImportUploadUrlRequest,
  type ImportUploadUrlResponse,
} from '@gradify/shared';
import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AppError } from '../../common/errors/appError';
import { refuseIfOver } from '../../common/guards/rateLimit.guard';
import { uuidv7 } from '../../lib/ids';
import { RATE_LIMIT_STORE, type RateLimitStore, rateLimitKey } from '../../lib/redis';
import { importOriginalKey, type ImportKeyParts, parseImportKey } from '../../lib/storage/keys';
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
    await this.countRequest(ownerId);
    await this.assertExamOwned(this.prisma, ownerId, input.examId);
    await this.limits.check(ownerId, 'uploadMaxBytes', input.size);
    await this.limits.check(ownerId, 'storageBytes', input.size);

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
      // Over the limit: the file would sit in storage uncounted.
      if (error instanceof AppError && error.code === 'LIMIT_REACHED') {
        await this.storage.deleteAllVersions(input.key);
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

  /** One bucket for every POST (upload URL, create, retry): 10 an hour per teacher. */
  private async countRequest(ownerId: string): Promise<void> {
    const { max, windowMs } = IMPORT_RATE_LIMIT;
    refuseIfOver(await this.store.hit(rateLimitKey('imports', ownerId), max, windowMs));
  }

  private async assertExamOwned(db: Tx, ownerId: string, examId: string): Promise<void> {
    const exam = await db.exam.findFirst({ where: { id: examId, ownerId }, select: { id: true } });
    if (!exam) throw new AppError('NOT_FOUND');
  }
}

const fieldError = (path: string, message: string) =>
  new AppError('VALIDATION_ERROR', { details: [{ path, message }] });
