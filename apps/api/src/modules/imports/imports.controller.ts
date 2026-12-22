import {
  type CreateImportRequest,
  createImportRequestSchema,
  type ImportJobView,
  type ImportUploadUrlRequest,
  importUploadUrlRequestSchema,
  type ImportUploadUrlResponse,
} from '@gradify/shared';
import { Body, Controller, Get, Header, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { type AuthenticatedUser, CurrentUser } from '../../common/decorators/currentUser.decorator';
import { uuidParam } from '../../common/pipes/uuidParam.pipe';
import { ZodValidationPipe } from '../../common/pipes/zodValidation.pipe';
import { ImportsService } from './imports.service';

@Controller('imports')
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  /** Creates nothing yet: the job is recorded once the uploaded file passes its checks. */
  @Post('upload-url')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  uploadUrl(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(importUploadUrlRequestSchema)) body: ImportUploadUrlRequest,
  ): Promise<ImportUploadUrlResponse> {
    return this.imports.createUploadUrl(user.id, body);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createImportRequestSchema)) body: CreateImportRequest,
  ): Promise<ImportJobView> {
    return this.imports.create(user.id, body);
  }

  /** A failed job, queued again; allowed once. */
  @Post(':id/retry')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  retry(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
  ): Promise<ImportJobView> {
    return this.imports.retry(user.id, id);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
  ): Promise<ImportJobView> {
    return this.imports.get(user.id, id);
  }
}
