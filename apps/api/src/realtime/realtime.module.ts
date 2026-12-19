import { Module } from '@nestjs/common';
import { AttemptsModule } from '../modules/attempts/attempts.module';
import { AuthModule } from '../modules/auth/auth.module';
import { RealtimeGateway } from './gateway';

@Module({
  imports: [AuthModule, AttemptsModule],
  providers: [RealtimeGateway],
  exports: [RealtimeGateway],
})
export class RealtimeModule {}
