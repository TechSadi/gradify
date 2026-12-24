import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ResultsModule } from '../results/results.module';
import { ExportsController } from './exports.controller';
import { ExportsService } from './exports.service';

@Module({
  imports: [AuditModule, ResultsModule],
  controllers: [ExportsController],
  providers: [ExportsService],
})
export class ExportsModule {}
