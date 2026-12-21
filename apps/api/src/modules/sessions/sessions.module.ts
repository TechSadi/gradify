import { Module } from '@nestjs/common';
import { SchedulerModule } from '../../realtime/deadlineScheduler';
import { AuditModule } from '../audit/audit.module';
import { PublishController } from './publish.controller';
import { PublishService } from './publish.service';
import { SessionsController } from './sessions.controller';
import { SessionsService } from './sessions.service';

@Module({
  imports: [AuditModule, SchedulerModule],
  controllers: [PublishController, SessionsController],
  providers: [PublishService, SessionsService],
})
export class SessionsModule {}
