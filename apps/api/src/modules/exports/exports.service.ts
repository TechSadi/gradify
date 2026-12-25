import { EXPORT_RATE_LIMIT } from '@gradify/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { refuseIfOver } from '../../common/guards/rateLimit.guard';
import { ENV, type Env } from '../../config/env';
import { RATE_LIMIT_STORE, type RateLimitStore, rateLimitKey } from '../../lib/redis';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { type ResultsExport, ResultsService } from '../results/results.service';
import { contentDisposition, exportFilename } from './filename';
import { writeResultsReport } from './pdf/resultsReport';
import { writeResultsWorkbook } from './xlsx/resultsWorkbook';

const FORMATS = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
} as const;
type Format = keyof typeof FORMATS;

/** Shared by every export format (docs/SECURITY.md, Rate limits). */
const BUCKET = 'exports';

/**
 * Result exports (docs/ARCHITECTURE.md, Exports): synchronous and streamed, 10 a minute per
 * teacher across formats, audited. Everything that can refuse happens before the first byte, so
 * an error is still a JSON error; a failure while streaming cuts the response
 * (AllExceptionsFilter).
 */
@Injectable()
export class ExportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly results: ResultsService,
    private readonly audit: AuditService,
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
    @Inject(ENV) private readonly env: Pick<Env, 'APP_NAME'>,
  ) {}

  /** The results workbook: Students, Questions and Summary sheets. */
  async resultsXlsx(ownerId: string, sessionId: string, tz: string, res: Response): Promise<void> {
    const { data, now } = await this.prepare(ownerId, sessionId, tz, 'xlsx', res);
    await writeResultsWorkbook(data, res, { tz, now });
  }

  /** The printable results report: summary, distribution, questions and students. */
  async resultsPdf(ownerId: string, sessionId: string, tz: string, res: Response): Promise<void> {
    const { data, now } = await this.prepare(ownerId, sessionId, tz, 'pdf', res);
    await writeResultsReport(data, res, { tz, now, appName: this.env.APP_NAME });
  }

  /**
   * The checks and headers every format shares: the rate limit (counted before the ownership
   * check, like publish), the owner's data (else NOT_FOUND), the audit row, then the headers.
   */
  private async prepare(
    ownerId: string,
    sessionId: string,
    tz: string,
    format: Format,
    res: Response,
  ): Promise<{ data: ResultsExport; now: Date }> {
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
        metadata: { format },
      }),
    );

    const now = new Date();
    const dated =
      data.startedAt ??
      (data.results.session.endedAt ? new Date(data.results.session.endedAt) : now);
    const { ascii, unicode } = exportFilename(data.results.session.examTitle, dated, tz, format);
    res.status(200);
    res.setHeader('Content-Type', FORMATS[format]);
    res.setHeader('Content-Disposition', contentDisposition(ascii, unicode));
    res.setHeader('Cache-Control', 'no-store');
    return { data, now };
  }
}
