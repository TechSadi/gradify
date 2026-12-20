import { Module } from '@nestjs/common';
import { LiveService } from './live.service';

/** The live view's reads. Presence and Prisma are global. */
@Module({
  providers: [LiveService],
  exports: [LiveService],
})
export class LiveModule {}
