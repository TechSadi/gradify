import { Module } from '@nestjs/common';
import { ANALYTICS_OPTIONS, AnalyticsService } from './analytics.service';

/** The session_stats cache. Needs only Prisma (global), so any module may import it. */
@Module({
  providers: [AnalyticsService, { provide: ANALYTICS_OPTIONS, useValue: {} }],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
