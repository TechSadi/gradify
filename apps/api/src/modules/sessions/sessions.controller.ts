import type { PublishResult, SessionListDTO } from '@gradify/shared';
import { Controller, Get, Header, Param, Post } from '@nestjs/common';
import { type AuthenticatedUser, CurrentUser } from '../../common/decorators/currentUser.decorator';
import { uuidParam } from '../../common/pipes/uuidParam.pipe';
import { SessionsService } from './sessions.service';

@Controller('sessions')
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@CurrentUser() user: AuthenticatedUser): Promise<SessionListDTO> {
    return this.sessions.list(user.id);
  }

  /** Run again (live sessions only). 201 with the new session, like publishing. */
  @Post(':id/duplicate')
  @Header('Cache-Control', 'no-store')
  duplicate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
  ): Promise<PublishResult> {
    return this.sessions.duplicate(user.id, id);
  }
}
