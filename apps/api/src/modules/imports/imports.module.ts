import { Module } from '@nestjs/common';
import { ENV } from '../../config/env';
import { StorageModule } from '../../lib/storage/storage.module';
import { JobsModule } from '../jobs/jobs.module';
import { LimitsModule } from '../limits/limits.module';
import { QuestionsModule } from '../questions/questions.module';
import { ImportPagesService } from './importPages.service';
import { ImportReviewService } from './importReview.service';
import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';
import { PAGE_RENDERER, pageRendererFactory } from './pageRenderer';

@Module({
  imports: [StorageModule, LimitsModule, JobsModule, QuestionsModule],
  controllers: [ImportsController],
  providers: [
    ImportsService,
    ImportReviewService,
    ImportPagesService,
    { provide: PAGE_RENDERER, useFactory: pageRendererFactory, inject: [ENV] },
  ],
})
export class ImportsModule {}
