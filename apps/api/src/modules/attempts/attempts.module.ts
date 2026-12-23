import { Module } from '@nestjs/common';
import { SchedulerModule } from '../../realtime/deadlineScheduler';
import { AnalyticsModule } from '../analytics/analytics.module';
import { AuditModule } from '../audit/audit.module';
import { AttemptsService } from './attempts.service';

@Module({
  imports: [AnalyticsModule, AuditModule, SchedulerModule],
  providers: [AttemptsService],
  exports: [AttemptsService],
})
export class AttemptsModule {}
