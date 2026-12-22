import { Module } from '@nestjs/common';
import { JOB_QUEUE, LoggingJobQueue } from './jobQueue';

@Module({
  providers: [{ provide: JOB_QUEUE, useClass: LoggingJobQueue }],
  exports: [JOB_QUEUE],
})
export class JobsModule {}
