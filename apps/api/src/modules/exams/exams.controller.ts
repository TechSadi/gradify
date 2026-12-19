import {
  type CreateExamInput,
  createExamSchema,
  type Delivery,
  deliverySchema,
  type DuplicateExamInput,
  duplicateExamSchema,
  type ExamDetailDTO,
  type ExamDTO,
  type ListExamsQuery,
  listExamsQuerySchema,
  type UpdateExamInput,
  updateExamSchema,
} from '@gradify/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { type AuthenticatedUser, CurrentUser } from '../../common/decorators/currentUser.decorator';
import { uuidParam } from '../../common/pipes/uuidParam.pipe';
import { ZodValidationPipe } from '../../common/pipes/zodValidation.pipe';
import { ExamsService } from './exams.service';

@Controller('exams')
export class ExamsController {
  constructor(private readonly exams: ExamsService) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createExamSchema)) body: CreateExamInput,
  ): Promise<ExamDTO> {
    return this.exams.create(user.id, body);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(listExamsQuerySchema)) query: ListExamsQuery,
  ): Promise<ExamDTO[]> {
    return this.exams.list(user.id, query);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
  ): Promise<ExamDetailDTO> {
    return this.exams.get(user.id, id);
  }

  @Patch(':id')
  @Header('Cache-Control', 'no-store')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Body(new ZodValidationPipe(updateExamSchema)) body: UpdateExamInput,
  ): Promise<ExamDTO> {
    return this.exams.update(user.id, id, body);
  }

  @Patch(':id/delivery')
  @HttpCode(HttpStatus.NO_CONTENT)
  setDelivery(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Body(new ZodValidationPipe(deliverySchema)) body: Delivery,
  ): Promise<void> {
    return this.exams.setDelivery(user.id, id, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  delete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
  ): Promise<void> {
    return this.exams.delete(user.id, id);
  }

  @Post(':id/duplicate')
  @Header('Cache-Control', 'no-store')
  duplicate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Body(new ZodValidationPipe(duplicateExamSchema)) body: DuplicateExamInput,
  ): Promise<ExamDTO> {
    return this.exams.duplicate(user.id, id, body);
  }
}
