import { type ExportQuery, exportQuerySchema } from '@gradify/shared';
import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { type AuthenticatedUser, CurrentUser } from '../../common/decorators/currentUser.decorator';
import { uuidParam } from '../../common/pipes/uuidParam.pipe';
import { ZodValidationPipe } from '../../common/pipes/zodValidation.pipe';
import { ExportsService } from './exports.service';

@Controller('sessions')
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  /**
   * The results workbook: Students, Questions and Summary sheets. Times in `tz` (the teacher's
   * zone; UTC when absent). Totals and aggregates only, never a student's answers.
   */
  @Get(':id/export.xlsx')
  async resultsXlsx(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Query(new ZodValidationPipe(exportQuerySchema)) query: ExportQuery,
    @Res() res: Response,
  ): Promise<void> {
    await this.exports.resultsXlsx(user.id, id, query.tz ?? 'UTC', res);
  }

  /**
   * The printable results report (pdfmake, no browser): summary, score distribution, questions
   * and students. Start and generation times in `tz`, UTC when absent. Aggregates and totals only.
   */
  @Get(':id/export.pdf')
  async resultsPdf(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Query(new ZodValidationPipe(exportQuerySchema)) query: ExportQuery,
    @Res() res: Response,
  ): Promise<void> {
    await this.exports.resultsPdf(user.id, id, query.tz ?? 'UTC', res);
  }
}
