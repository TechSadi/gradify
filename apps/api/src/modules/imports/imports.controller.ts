import {
  type CreateImportRequest,
  createImportRequestSchema,
  type ImportAddToExamResult,
  type ImportApproveAllResult,
  type ImportDraftList,
  type ImportDraftUpdate,
  importDraftUpdateSchema,
  type ImportDraftView,
  type ImportJobView,
  type ImportPageUrl,
  type ImportUploadUrlRequest,
  importUploadUrlRequestSchema,
  type ImportUploadUrlResponse,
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
} from '@nestjs/common';
import { type AuthenticatedUser, CurrentUser } from '../../common/decorators/currentUser.decorator';
import { pageParam } from '../../common/pipes/pageParam.pipe';
import { uuidParam } from '../../common/pipes/uuidParam.pipe';
import { ZodValidationPipe } from '../../common/pipes/zodValidation.pipe';
import { ImportPagesService } from './importPages.service';
import { ImportReviewService } from './importReview.service';
import { ImportsService } from './imports.service';

@Controller('imports')
export class ImportsController {
  constructor(
    private readonly imports: ImportsService,
    private readonly review: ImportReviewService,
    private readonly pages: ImportPagesService,
  ) {}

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

  @Get(':id/drafts')
  @Header('Cache-Control', 'no-store')
  drafts(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
  ): Promise<ImportDraftList> {
    return this.review.list(user.id, id);
  }

  /** Before ':id/drafts/:draftId', so "approve-all" is never read as a draft id. */
  @Post(':id/drafts/approve-all')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  approveAll(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
  ): Promise<ImportApproveAllResult> {
    return this.review.approveAll(user.id, id);
  }

  @Patch(':id/drafts/:draftId')
  @Header('Cache-Control', 'no-store')
  updateDraft(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Param('draftId', uuidParam) draftId: string,
    @Body(new ZodValidationPipe(importDraftUpdateSchema)) body: ImportDraftUpdate,
  ): Promise<ImportDraftView> {
    return this.review.update(user.id, id, draftId, body);
  }

  @Post(':id/drafts/:draftId/approve')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  approve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Param('draftId', uuidParam) draftId: string,
  ): Promise<ImportDraftView> {
    return this.review.approve(user.id, id, draftId);
  }

  @Delete(':id/drafts/:draftId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  removeDraft(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Param('draftId', uuidParam) draftId: string,
  ): Promise<void> {
    return this.review.remove(user.id, id, draftId);
  }

  @Post(':id/add-to-exam')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  addToExam(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
  ): Promise<ImportAddToExamResult> {
    return this.review.addToExam(user.id, id);
  }

  /** A signed URL of the page's PNG, rendered on first use. */
  @Get(':id/pages/:n')
  @Header('Cache-Control', 'no-store')
  page(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Param('n', pageParam) n: number,
  ): Promise<ImportPageUrl> {
    return this.pages.pageUrl(user.id, id, n);
  }
}
