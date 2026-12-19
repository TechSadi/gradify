import { Module } from '@nestjs/common';
import { SchedulerModule } from '../../realtime/deadlineScheduler';
import { AuditModule } from '../audit/audit.module';
import { AttemptsService } from './attempts.service';

@Module({
  imports: [AuditModule, SchedulerModule],
  providers: [AttemptsService],
  exports: [AttemptsService],
})
export class AttemptsModule {}
