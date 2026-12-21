import { Global, Module } from '@nestjs/common';
import { LiveModule } from '../modules/live/live.module';
import { ROSTER_OPTIONS, RosterBatcher } from './rosterBatcher';

/**
 * The roster batcher, global so joining (StudentService) and the gateway queue changes without
 * importing the live module themselves.
 */
@Global()
@Module({
  imports: [LiveModule],
  providers: [RosterBatcher, { provide: ROSTER_OPTIONS, useValue: {} }],
  exports: [RosterBatcher],
})
export class RosterModule {}
