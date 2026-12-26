import { Module } from '@nestjs/common';
import { AttemptsModule } from '../modules/attempts/attempts.module';
import { AuthModule } from '../modules/auth/auth.module';
import { IntegrityModule } from '../modules/integrity/integrity.module';
import { LiveModule } from '../modules/live/live.module';
import { SessionCommandsModule } from '../modules/live/sessionCommands.module';
import { RealtimeGateway } from './gateway';

@Module({
  imports: [AuthModule, AttemptsModule, IntegrityModule, LiveModule, SessionCommandsModule],
  providers: [RealtimeGateway],
  exports: [RealtimeGateway],
})
export class RealtimeModule {}
