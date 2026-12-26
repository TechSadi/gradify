import { Module } from '@nestjs/common';
import { SchedulerModule } from '../../realtime/deadlineScheduler';
import { AttemptsModule } from '../attempts/attempts.module';
import { DEVICES_OPTIONS, DevicesService } from './devices.service';
import { IntegrityService } from './integrity.service';

/** SchedulerModule for the attempts' lock, shared with finalize. The hub and roster are global. */
@Module({
  imports: [AttemptsModule, SchedulerModule],
  providers: [IntegrityService, DevicesService, { provide: DEVICES_OPTIONS, useValue: {} }],
  exports: [IntegrityService, DevicesService],
})
export class IntegrityModule {}
