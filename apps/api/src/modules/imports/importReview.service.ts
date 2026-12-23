import {
  type DraftQuestion,
  draftQuestionSchema,
  type ImportAddToExamResult,
  type ImportApproveAllResult,
  type ImportDraftList,
  type ImportDraftUpdate,
  type ImportDraftView,
  type QuestionType,
  validateQuestion,
} from '@gradify/shared';
import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/appError';
import { ZodValidationPipe } from '../../common/pipes/zodValidation.pipe';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import { QuestionsService } from '../questions/questions.service';
import {
  DRAFT_ORDER,
  IMPORT_DRAFT_SELECT,
  type ImportDraftRow,
  LISTED_DRAFTS,
  toImportDraftView,
} from './imports.serializer';

/** The builder's new-question options (apps/web questionDraft.newQuestion). */
const NEW_MCQ_OPTION_COUNT = 4;

interface LockedJob {
  id: string;
  examId: string;
  status: string;
}

const draftQuestionPipe = new ZodValidationPipe(draftQuestionSchema);

/**
 * Review and approve (docs/ARCHITECTURE.md › Import and OCR pipeline): drafts are edited like
 * builder questions, approved when they pass the builder's checks, and only "Add to exam" turns
 * them into questions, all in one transaction. Every change locks the job row first, so edits
 * and add-to-exam never interleave. Nothing here is published.
 */
@Injectable()
export class ImportReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly questions: QuestionsService,
  ) {}

  /** Every draft not removed, in paper order. Readable in any status by the owner. */
  async list(ownerId: string, jobId: string): Promise<ImportDraftList> {
    const job = await this.prisma.importJob.findFirst({
      where: { id: jobId, ownerId, exam: { ownerId } },
      select: { id: true },
    });
    if (!job) throw new AppError('NOT_FOUND');
    return { drafts: await this.listDrafts(this.prisma, jobId) };
  }

  update(
    ownerId: string,
    jobId: string,
    draftId: string,
    input: ImportDraftUpdate,
  ): Promise<ImportDraftView> {
    return this.prisma.transaction(async (tx) => {
      await this.lockReviewable(tx, ownerId, jobId);
      const current = toImportDraftView(await this.editableDraft(tx, jobId, draftId));
      const merged = draftQuestionPipe.transform(mergeDraft(current, input));
      const [row] = await tx.importDraft.updateManyAndReturn({
        where: { id: draftId, jobId },
        data: {
          proposedType: merged.type,
          stem: merged.stem,
          options: merged.options,
          proposedCorrect: merged.correct ?? Prisma.DbNull,
          points: merged.points,
          explanation: merged.explanation,
          matchRules: merged.matchRules,
          edited: true,
          status: 'pending',
        },
        select: IMPORT_DRAFT_SELECT,
      });
      if (!row) throw new AppError('NOT_FOUND');
      return toImportDraftView(row);
    });
  }

  approve(ownerId: string, jobId: string, draftId: string): Promise<ImportDraftView> {
    return this.prisma.transaction(async (tx) => {
      await this.lockReviewable(tx, ownerId, jobId);
      const draft = toImportDraftView(await this.editableDraft(tx, jobId, draftId));
      const issues = validateQuestion(draft);
      if (issues.length > 0) throw new AppError('IMPORT_DRAFT_INVALID', { details: { issues } });
      const [row] = await tx.importDraft.updateManyAndReturn({
        where: { id: draftId, jobId },
        data: { status: 'approved' },
        select: IMPORT_DRAFT_SELECT,
      });
      if (!row) throw new AppError('NOT_FOUND');
      return toImportDraftView(row);
    });
  }

  /** Removing twice is fine; a draft already added to the exam stays. */
  remove(ownerId: string, jobId: string, draftId: string): Promise<void> {
    return this.prisma.transaction(async (tx) => {
      await this.lockReviewable(tx, ownerId, jobId);
      const draft = await this.findDraft(tx, jobId, draftId);
      if (draft.status === 'removed') return;
      if (draft.questionId !== null) throw new AppError('IMPORT_NOT_IN_REVIEW');
      await tx.importDraft.updateMany({
        where: { id: draftId, jobId },
        data: { status: 'removed' },
      });
    });
  }

  /** Approves every pending draft that passes the checks; the rest stay for the teacher. */
  approveAll(ownerId: string, jobId: string): Promise<ImportApproveAllResult> {
    return this.prisma.transaction(async (tx) => {
      await this.lockReviewable(tx, ownerId, jobId);
      const pending = await tx.importDraft.findMany({
        where: { jobId, status: 'pending', questionId: null },
        select: IMPORT_DRAFT_SELECT,
        orderBy: [...DRAFT_ORDER],
      });
      const valid = pending
        .filter((row) => validateQuestion(toImportDraftView(row)).length === 0)
        .map(({ id }) => id);
      if (valid.length > 0) {
        await tx.importDraft.updateMany({
          where: { jobId, id: { in: valid } },
          data: { status: 'approved' },
        });
      }
      return {
        approved: valid.length,
        needsFixing: pending.length - valid.length,
        drafts: await this.listDrafts(tx, jobId),
      };
    });
  }

  /**
   * The approved drafts become questions at the end of the exam, in paper order, all or none,
   * and the job is done. Checked again here: the builder's rules and the questions limit.
   */
  addToExam(ownerId: string, jobId: string): Promise<ImportAddToExamResult> {
    return this.prisma.transaction(async (tx) => {
      const job = await this.lockReviewable(tx, ownerId, jobId);
      const approved = await tx.importDraft.findMany({
        where: { jobId, status: 'approved', questionId: null },
        select: IMPORT_DRAFT_SELECT,
        orderBy: [...DRAFT_ORDER],
      });
      if (approved.length === 0) throw new AppError('IMPORT_NOTHING_APPROVED');

      const items = approved.map((row) => {
        const view = toImportDraftView(row);
        const issues = validateQuestion(view);
        if (issues.length > 0) {
          throw new AppError('IMPORT_DRAFT_INVALID', { details: { issues, draftId: row.id } });
        }
        return {
          question: toDraftQuestion(view),
          importConfidence: row.confidence,
          importDraftId: row.id,
        };
      });
      const questionIds = await this.questions.addImported(tx, ownerId, job.examId, items);

      const draftIds = items.map(({ importDraftId }) => importDraftId);
      await tx.$executeRaw`
        UPDATE import_drafts AS d
           SET question_id = m.question_id, updated_at = now()
          FROM unnest(${draftIds}::uuid[], ${questionIds}::uuid[]) AS m (draft_id, question_id)
         WHERE d.id = m.draft_id AND d.job_id = ${jobId}::uuid`;
      await tx.importJob.update({ where: { id: jobId }, data: { status: 'done' } });
      return { added: items.length, examId: job.examId };
    });
  }

  private async listDrafts(db: Tx, jobId: string): Promise<ImportDraftView[]> {
    const rows = await db.importDraft.findMany({
      where: { jobId, ...LISTED_DRAFTS },
      select: IMPORT_DRAFT_SELECT,
      orderBy: [...DRAFT_ORDER],
    });
    return rows.map(toImportDraftView);
  }

  /**
   * Locks the owner's job row until the transaction ends and checks that its drafts can change:
   * `review`, or `failed` with drafts kept. 404 for another teacher's job.
   */
  private async lockReviewable(tx: Tx, ownerId: string, jobId: string): Promise<LockedJob> {
    const [job] = await tx.$queryRaw<{ id: string; exam_id: string; status: string }[]>`
      SELECT j.id, j.exam_id, j.status::text AS status
        FROM import_jobs j
        JOIN exams e ON e.id = j.exam_id
       WHERE j.id = ${jobId}::uuid AND j.owner_id = ${ownerId}::uuid AND e.owner_id = ${ownerId}::uuid
         FOR UPDATE OF j`;
    if (!job) throw new AppError('NOT_FOUND');
    let reviewable = job.status === 'review';
    if (job.status === 'failed') {
      reviewable = (await tx.importDraft.count({ where: { jobId, ...LISTED_DRAFTS } })) > 0;
    }
    if (!reviewable) throw new AppError('IMPORT_NOT_IN_REVIEW');
    return { id: job.id, examId: job.exam_id, status: job.status };
  }

  private async findDraft(tx: Tx, jobId: string, draftId: string): Promise<ImportDraftRow> {
    const draft = await tx.importDraft.findFirst({
      where: { id: draftId, jobId },
      select: IMPORT_DRAFT_SELECT,
    });
    if (!draft) throw new AppError('NOT_FOUND');
    return draft;
  }

  /** Removed drafts and drafts already added to the exam can't change. */
  private async editableDraft(tx: Tx, jobId: string, draftId: string): Promise<ImportDraftRow> {
    const draft = await this.findDraft(tx, jobId, draftId);
    if (draft.status === 'removed' || draft.questionId !== null) {
      throw new AppError('IMPORT_NOT_IN_REVIEW');
    }
    return draft;
  }
}

/** Options and answer of a type, as a new question in the builder starts. */
function defaultsFor(type: QuestionType): Pick<DraftQuestion, 'options' | 'correct'> {
  switch (type) {
    case 'mcq':
      return {
        options: Array.from({ length: NEW_MCQ_OPTION_COUNT }, (_, index) => ({
          id: `o${index + 1}`,
          text: '',
        })),
        correct: null,
      } as Pick<DraftQuestion, 'options' | 'correct'>;
    case 'true_false':
      return { options: [true, false], correct: null } as Pick<
        DraftQuestion,
        'options' | 'correct'
      >;
    case 'fill_blank':
      return { options: [], correct: null } as Pick<DraftQuestion, 'options' | 'correct'>;
  }
}

/** The draft with the fields sent; a new type starts from its defaults unless they are sent. */
function mergeDraft(current: ImportDraftView, input: ImportDraftUpdate): Record<string, unknown> {
  const type = input.type ?? current.type;
  const base = type === current.type ? current : defaultsFor(type);
  return {
    type,
    stem: input.stem ?? current.stem,
    options: input.options ?? base.options,
    correct: input.correct !== undefined ? input.correct : base.correct,
    points: input.points ?? current.points,
    explanation: input.explanation !== undefined ? input.explanation : current.explanation,
    matchRules: input.matchRules ?? current.matchRules,
  };
}

/** The builder's question inside a draft view. */
function toDraftQuestion(view: ImportDraftView): DraftQuestion {
  return draftQuestionSchema.parse({
    type: view.type,
    stem: view.stem,
    options: view.options,
    correct: view.correct,
    points: view.points,
    explanation: view.explanation,
    matchRules: view.matchRules,
  });
}
