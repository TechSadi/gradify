import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PublishController } from './publish.controller';
import { PublishService } from './publish.service';

@Module({
  imports: [AuditModule],
  controllers: [PublishController],
  providers: [PublishService],
})
export class SessionsModule {}
