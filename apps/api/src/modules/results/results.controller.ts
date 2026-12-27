import type {
  ParticipantDetails,
  SessionResults,
  SessionStudents,
  SessionTrends,
} from '@gradify/shared';
import { Controller, Get, Header, Param } from '@nestjs/common';
import { type AuthenticatedUser, CurrentUser } from '../../common/decorators/currentUser.decorator';
import { uuidParam } from '../../common/pipes/uuidParam.pipe';
import { ResultsService } from './results.service';

@Controller('sessions')
export class ResultsController {
  constructor(private readonly results: ResultsService) {}

  /** The Overview tab: aggregates only, never a student's answers. */
  @Get(':id/results')
  @Header('Cache-Control', 'no-store')
  forSession(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
  ): Promise<SessionResults> {
    return this.results.forSession(user.id, id);
  }

  /** The Students tab: totals and rank per participant, never a per-question answer. */
  @Get(':id/students')
  @Header('Cache-Control', 'no-store')
  students(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
  ): Promise<SessionStudents> {
    return this.results.studentsFor(user.id, id);
  }

  /** The "Student details" pop-up: one participant's totals, times, rank and monitoring. */
  @Get(':id/participants/:pid')
  @Header('Cache-Control', 'no-store')
  participant(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Param('pid', uuidParam) pid: string,
  ): Promise<ParticipantDetails> {
    return this.results.participantDetails(user.id, id, pid);
  }

  /** Average and median of the sessions of the same exam. */
  @Get(':id/trends')
  @Header('Cache-Control', 'no-store')
  trends(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
  ): Promise<SessionTrends> {
    return this.results.trendsFor(user.id, id);
  }
}
