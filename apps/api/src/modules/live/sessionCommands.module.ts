import { Module } from '@nestjs/common';
import { SchedulerModule } from '../../realtime/deadlineScheduler';
import { AttemptsModule } from '../attempts/attempts.module';
import { AuditModule } from '../audit/audit.module';
import { EmailModule } from '../email/email.module';
import { LiveModule } from './live.module';
import { SessionCommandsService } from './sessionCommands.service';

/**
 * The teacher's session commands and the live end timer. Apart from LiveModule, which the global
 * roster batcher imports, so the reads stay free of the attempts module. Presence, the roster
 * batcher and the socket hub are global.
 */
@Module({
  imports: [LiveModule, AttemptsModule, AuditModule, EmailModule, SchedulerModule],
  providers: [SessionCommandsService],
  exports: [SessionCommandsService],
})
export class SessionCommandsModule {}
