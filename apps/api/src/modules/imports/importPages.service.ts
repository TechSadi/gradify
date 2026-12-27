import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  IMPORT_MAX_BYTES,
  IMPORT_PAGE_RENDER_RATE_LIMIT,
  type ImportPageUrl,
  PRESIGN_GET_TTL_S,
} from '@gradify/shared';
import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AppError } from '../../common/errors/appError';
import { refuseIfOver } from '../../common/guards/rateLimit.guard';
import { ImportProcessError } from '../../lib/importProcess';
import { KeyedLock } from '../../lib/keyedLock';
import { RATE_LIMIT_STORE, type RateLimitStore, rateLimitKey } from '../../lib/redis';
import { importPageKey } from '../../lib/storage/keys';
import {
  isObjectMissing,
  STORAGE_TOKEN,
  type StorageService,
  StorageTooLargeError,
} from '../../lib/storage/storage.service';
import { PrismaService } from '../../prisma/prisma.service';
import { kindOf } from './imports.serializer';
import { sha256 } from './inspect';
import { PAGE_RENDERER, type PageRenderer } from './pageRenderer';

/** A rendered page is a PNG of at most 2,000 px a side; anything far bigger is not ours. */
const MAX_PAGE_PNG_BYTES = 20 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Every render shares one key: one render at a time in the whole process (memory). */
const RENDER_LOCK = 'import-page-render';

/**
 * Page images for the review screen (docs/ARCHITECTURE.md › Import and OCR pipeline): the worker
 * renders a PDF page on demand, the PNG is cached in B2 next to the original, and the teacher
 * gets a 10-minute signed URL that opens inline.
 */
@Injectable()
export class ImportPagesService {
  private readonly lock = new KeyedLock();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_TOKEN) private readonly storage: StorageService,
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
    @Inject(PAGE_RENDERER) private readonly render: PageRenderer,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(ImportPagesService.name);
  }

  async pageUrl(ownerId: string, jobId: string, page: number): Promise<ImportPageUrl> {
    // Every call counts, cached or not.
    const { max, windowMs } = IMPORT_PAGE_RENDER_RATE_LIMIT;
    refuseIfOver(await this.store.hit(rateLimitKey('import-pages', ownerId), max, windowMs));

    const job = await this.prisma.importJob.findFirst({
      where: { id: jobId, ownerId, exam: { ownerId } },
      select: {
        id: true,
        fileKey: true,
        fileHash: true,
        mime: true,
        pageCount: true,
        skippedPages: true,
      },
    });
    if (!job) throw new AppError('NOT_FOUND');
    if (
      kindOf(job.mime) !== 'pdf' ||
      job.pageCount === null ||
      page > job.pageCount ||
      job.skippedPages.includes(page)
    ) {
      throw new AppError('IMPORT_PAGE_UNAVAILABLE');
    }

    const key = importPageKey(ownerId, job.id, page);
    if (!(await this.storage.head(key))) {
      await this.lock.run(RENDER_LOCK, async () => {
        // Another request may have rendered it while this one waited.
        if (await this.storage.head(key)) return;
        await this.renderAndStore(job, page, key);
      });
    }

    const now = Date.now();
    const url = await this.storage.presignGet(key, { inline: true });
    return { url, expiresAt: new Date(now + PRESIGN_GET_TTL_S * 1000).toISOString() };
  }

  private async renderAndStore(
    { id: jobId, fileKey, fileHash }: { id: string; fileKey: string; fileHash: string },
    page: number,
    key: string,
  ) {
    const tempDir = await mkdtemp(join(tmpdir(), 'gradify-page-'));
    try {
      const inputPath = join(tempDir, 'input');
      const outPath = join(tempDir, 'page.png');
      try {
        await this.storage.download(fileKey, inputPath, IMPORT_MAX_BYTES);
      } catch (error) {
        if (error instanceof StorageTooLargeError) throw this.unavailable(jobId, page, 'too_large');
        // The bucket's lifecycle rule deletes originals 30 days after their upload.
        if (isObjectMissing(error)) throw this.unavailable(jobId, page, 'missing');
        throw error;
      }
      // Uploaded again after POST /api/imports checked it: never rendered.
      if ((await sha256(inputPath)) !== fileHash) throw this.unavailable(jobId, page, 'changed');
      try {
        await this.render({ inputPath, outPath, page, tempDir });
      } catch (error) {
        // The worker's code only: its stderr could quote the file.
        const reason = error instanceof ImportProcessError ? error.code : 'error';
        throw this.unavailable(jobId, page, reason);
      }
      let png: Buffer;
      try {
        png = await readFile(outPath);
      } catch {
        throw this.unavailable(jobId, page, 'no_output');
      }
      if (png.length > MAX_PAGE_PNG_BYTES || !png.subarray(0, 8).equals(PNG_SIGNATURE)) {
        throw this.unavailable(jobId, page, 'not_png');
      }
      await this.storage.upload(key, png, 'image/png');
    } finally {
      await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private unavailable(jobId: string, page: number, reason: string): AppError {
    this.logger.warn({ jobId, page, reason }, 'A page render failed');
    return new AppError('IMPORT_PAGE_UNAVAILABLE');
  }
}
