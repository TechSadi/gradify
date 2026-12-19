import { type PublishExamInput, publishExamSchema, type PublishResult } from '@gradify/shared';
import { Body, Controller, Header, Param, Post } from '@nestjs/common';
import { type AuthenticatedUser, CurrentUser } from '../../common/decorators/currentUser.decorator';
import { uuidParam } from '../../common/pipes/uuidParam.pipe';
import { ZodValidationPipe } from '../../common/pipes/zodValidation.pipe';
import { PublishService } from './publish.service';

@Controller('exams')
export class PublishController {
  constructor(private readonly publishing: PublishService) {}

  @Post(':id/publish')
  @Header('Cache-Control', 'no-store')
  publish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Body(new ZodValidationPipe(publishExamSchema)) body: PublishExamInput,
  ): Promise<PublishResult> {
    return this.publishing.publish(user.id, id, body);
  }
}
