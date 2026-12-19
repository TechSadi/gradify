import { Module } from '@nestjs/common';
import { SchedulerModule } from '../../realtime/deadlineScheduler';
import { AuditModule } from '../audit/audit.module';
import { PublishController } from './publish.controller';
import { PublishService } from './publish.service';

@Module({
  imports: [AuditModule, SchedulerModule],
  controllers: [PublishController],
  providers: [PublishService],
})
export class SessionsModule {}
