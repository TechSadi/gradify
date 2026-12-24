import { EXPORT_RATE_LIMIT } from '@gradify/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { refuseIfOver } from '../../common/guards/rateLimit.guard';
import { RATE_LIMIT_STORE, type RateLimitStore, rateLimitKey } from '../../lib/redis';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ResultsService } from '../results/results.service';
import { contentDisposition, exportFilename } from './filename';
import { writeResultsWorkbook } from './xlsx/resultsWorkbook';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Shared by every export format (docs/SECURITY.md, Rate limits). */
const BUCKET = 'exports';

/**
 * Result exports (docs/ARCHITECTURE.md, Exports): synchronous and streamed, 10 a minute per
 * teacher, audited. Everything that can refuse happens before the first byte, so an error is
 * still a JSON error; a failure while streaming cuts the response (AllExceptionsFilter).
 */
@Injectable()
export class ExportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly results: ResultsService,
    private readonly audit: AuditService,
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
  ) {}

  async resultsXlsx(ownerId: string, sessionId: string, tz: string, res: Response): Promise<void> {
    // Counted before the ownership check, like publish.
    const { max, windowMs } = EXPORT_RATE_LIMIT;
    refuseIfOver(await this.store.hit(rateLimitKey(BUCKET, ownerId), max, windowMs));

    const data = await this.results.exportData(ownerId, sessionId);
    await this.prisma.transaction((tx) =>
      this.audit.record(tx, {
        actorType: 'teacher',
        actorId: ownerId,
        action: 'results.exported',
        targetType: 'session',
        targetId: sessionId,
        metadata: { format: 'xlsx' },
      }),
    );

    const now = new Date();
    const dated =
      data.startedAt ??
      (data.results.session.endedAt ? new Date(data.results.session.endedAt) : now);
    const { ascii, unicode } = exportFilename(data.results.session.examTitle, dated, tz, 'xlsx');
    res.status(200);
    res.setHeader('Content-Type', XLSX_TYPE);
    res.setHeader('Content-Disposition', contentDisposition(ascii, unicode));
    res.setHeader('Cache-Control', 'no-store');
    await writeResultsWorkbook(data, res, { tz, now });
  }
}
