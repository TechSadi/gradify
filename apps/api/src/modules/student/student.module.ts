import { JOIN_ANOMALY } from '@gradify/shared';
import { Module } from '@nestjs/common';
import { AttemptsModule } from '../attempts/attempts.module';
import { AuthModule } from '../auth/auth.module';
import {
  DEFAULT_JOIN_MIN_RESPONSE_MS,
  JOIN_ANOMALY_CONFIG,
  JOIN_MIN_RESPONSE_MS,
  JoinGuard,
  JoinLimiter,
} from './join.guard';
import { StudentController } from './student.controller';
import { StudentService } from './student.service';

@Module({
  imports: [AuthModule, AttemptsModule],
  controllers: [StudentController],
  providers: [
    StudentService,
    JoinLimiter,
    JoinGuard,
    { provide: JOIN_ANOMALY_CONFIG, useValue: JOIN_ANOMALY },
    { provide: JOIN_MIN_RESPONSE_MS, useValue: DEFAULT_JOIN_MIN_RESPONSE_MS },
  ],
})
export class StudentModule {}
