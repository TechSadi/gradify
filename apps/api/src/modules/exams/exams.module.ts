import { Module } from '@nestjs/common';
import { LimitsModule } from '../limits/limits.module';
import { UsersModule } from '../users/users.module';
import { ExamsController } from './exams.controller';
import { ExamsService } from './exams.service';

@Module({
  // LimitsService and StorageCleanup: deleting an exam frees and deletes its import files.
  imports: [LimitsModule, UsersModule],
  controllers: [ExamsController],
  providers: [ExamsService],
  exports: [ExamsService],
})
export class ExamsModule {}
