import {
  type DraftQuestion,
  draftQuestionSchema,
  type QuestionDTO,
  type QuestionOrderInput,
  questionOrderSchema,
} from '@gradify/shared';
import {
  Body,
  Controller,
  Delete,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { type AuthenticatedUser, CurrentUser } from '../../common/decorators/currentUser.decorator';
import { uuidParam } from '../../common/pipes/uuidParam.pipe';
import { ZodValidationPipe } from '../../common/pipes/zodValidation.pipe';
import { QuestionsService } from './questions.service';

/** Questions are read with their exam: GET /api/exams/:id. */
@Controller('exams/:id/questions')
export class QuestionsController {
  constructor(private readonly questions: QuestionsService) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  add(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) examId: string,
    @Body(new ZodValidationPipe(draftQuestionSchema)) body: DraftQuestion,
  ): Promise<QuestionDTO> {
    return this.questions.add(user.id, examId, body);
  }

  // Before ':questionId', which would match "order" too.
  @Patch('order')
  @HttpCode(HttpStatus.NO_CONTENT)
  reorder(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) examId: string,
    @Body(new ZodValidationPipe(questionOrderSchema)) body: QuestionOrderInput,
  ): Promise<void> {
    return this.questions.reorder(user.id, examId, body);
  }

  /** Takes the whole question, not only what changed. */
  @Patch(':questionId')
  @Header('Cache-Control', 'no-store')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) examId: string,
    @Param('questionId', uuidParam) questionId: string,
    @Body(new ZodValidationPipe(draftQuestionSchema)) body: DraftQuestion,
  ): Promise<QuestionDTO> {
    return this.questions.update(user.id, examId, questionId, body);
  }

  @Delete(':questionId')
  @HttpCode(HttpStatus.NO_CONTENT)
  delete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) examId: string,
    @Param('questionId', uuidParam) questionId: string,
  ): Promise<void> {
    return this.questions.delete(user.id, examId, questionId);
  }

  @Post(':questionId/duplicate')
  @Header('Cache-Control', 'no-store')
  duplicate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) examId: string,
    @Param('questionId', uuidParam) questionId: string,
  ): Promise<QuestionDTO> {
    return this.questions.duplicate(user.id, examId, questionId);
  }
}
