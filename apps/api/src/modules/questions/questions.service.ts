import {
  type DraftQuestion,
  type PlanLimit,
  PLANS,
  type QuestionDTO,
  type QuestionOrderInput,
} from '@gradify/shared';
import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/appError';
import { uuidv7 } from '../../lib/ids';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import { ExamsService } from '../exams/exams.service';
import {
  QUESTION_COPY_SELECT,
  QUESTION_SELECT,
  toQuestionCopy,
  toQuestionData,
  toQuestionDTO,
} from './questions.serializer';

const MAX_QUESTIONS = PLANS.free.questionsPerExam;
const QUESTIONS_CHANGED = 'The questions have changed. Refresh and try again.';

/** An approved import draft on its way into the exam. */
export interface ImportedQuestion {
  question: DraftQuestion;
  /** The draft's confidence, kept on the question. */
  importConfidence: number;
  importDraftId: string;
}

/**
 * Every change starts with ExamsService.touchDraft: it checks the owner and locks the exam, so
 * the counts and positions read after it can't change before the transaction ends.
 * Positions only give the order; deleting leaves gaps.
 */
@Injectable()
export class QuestionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly exams: ExamsService,
  ) {}

  /** Adds the question at the end. */
  add(ownerId: string, examId: string, input: DraftQuestion): Promise<QuestionDTO> {
    return this.prisma.transaction(async (tx) => {
      await this.exams.touchDraft(tx, ownerId, examId);
      const lastPosition = await this.lastPositionWithRoom(tx, examId);
      const question = await tx.question.create({
        data: { ...toQuestionData(input), examId, position: lastPosition + 1 },
        select: QUESTION_SELECT,
      });
      return toQuestionDTO(question);
    });
  }

  /**
   * Adds imported questions at the end, in the given order, inside the caller's transaction.
   * All of them or none: the batch must fit under the questions limit. Returns their ids.
   */
  async addImported(
    tx: Tx,
    ownerId: string,
    examId: string,
    items: readonly ImportedQuestion[],
  ): Promise<string[]> {
    await this.exams.touchDraft(tx, ownerId, examId);
    const lastPosition = await this.lastPositionWithRoom(tx, examId, items.length);
    const rows = items.map((item) => ({ id: uuidv7(), item }));
    await tx.question.createMany({
      data: rows.map(({ id, item }, index) => ({
        ...toQuestionData(item.question),
        id,
        examId,
        position: lastPosition + index + 1,
        source: 'import' as const,
        importConfidence: item.importConfidence,
        importDraftId: item.importDraftId,
      })),
    });
    return rows.map(({ id }) => id);
  }

  /** Replaces the question's content. Its id, place and source stay. */
  update(ownerId: string, examId: string, id: string, input: DraftQuestion): Promise<QuestionDTO> {
    return this.prisma.transaction(async (tx) => {
      await this.exams.touchDraft(tx, ownerId, examId);
      const [question] = await tx.question.updateManyAndReturn({
        where: { id, examId, exam: { ownerId } },
        data: toQuestionData(input),
        select: QUESTION_SELECT,
      });
      if (!question) throw new AppError('NOT_FOUND');
      return toQuestionDTO(question);
    });
  }

  delete(ownerId: string, examId: string, id: string): Promise<void> {
    return this.prisma.transaction(async (tx) => {
      await this.exams.touchDraft(tx, ownerId, examId);
      const { count } = await tx.question.deleteMany({
        where: { id, examId, exam: { ownerId } },
      });
      if (count === 0) throw new AppError('NOT_FOUND');
    });
  }

  /** Puts a copy right after the original. */
  duplicate(ownerId: string, examId: string, id: string): Promise<QuestionDTO> {
    return this.prisma.transaction(async (tx) => {
      await this.exams.touchDraft(tx, ownerId, examId);
      const original = await tx.question.findFirst({
        where: { id, examId, exam: { ownerId } },
        select: { ...QUESTION_COPY_SELECT, position: true },
      });
      if (!original) throw new AppError('NOT_FOUND');
      await this.lastPositionWithRoom(tx, examId);

      // Positions may overlap during this statement: the unique constraint is checked at its end.
      await tx.question.updateMany({
        where: { examId, position: { gt: original.position } },
        data: { position: { increment: 1 } },
      });
      const copy = await tx.question.create({
        data: { ...toQuestionCopy(original), examId, position: original.position + 1 },
        select: QUESTION_SELECT,
      });
      return toQuestionDTO(copy);
    });
  }

  /** `questionIds` must be exactly the exam's questions: another tab may have changed them. */
  reorder(ownerId: string, examId: string, { questionIds }: QuestionOrderInput): Promise<void> {
    return this.prisma.transaction(async (tx) => {
      await this.exams.touchDraft(tx, ownerId, examId);
      const questions = await tx.question.findMany({
        where: { examId, exam: { ownerId } },
        select: { id: true },
      });
      // The schema already refuses repeated ids, so equal sizes and no strangers mean equal sets.
      const known = new Set(questions.map(({ id }) => id));
      if (questionIds.length !== known.size || !questionIds.every((id) => known.has(id))) {
        throw new AppError('VALIDATION_ERROR', { message: QUESTIONS_CHANGED });
      }
      // One statement, so the unique constraint sees only the final order.
      await tx.$executeRaw`
        UPDATE questions
        SET position = new_order.position
        FROM unnest(${questionIds}::uuid[]) WITH ORDINALITY AS new_order (id, position)
        WHERE questions.id = new_order.id AND questions.exam_id = ${examId}::uuid`;
    });
  }

  /**
   * The highest position in use (0 without questions). Refuses when `adding` more questions would
   * pass the limit.
   */
  private async lastPositionWithRoom(tx: Tx, examId: string, adding = 1): Promise<number> {
    const { _count, _max } = await tx.question.aggregate({
      where: { examId },
      _count: true,
      _max: { position: true },
    });
    if (_count + adding > MAX_QUESTIONS) {
      throw new AppError('LIMIT_REACHED', {
        message: `An exam can have up to ${MAX_QUESTIONS} questions.`,
        details: { limit: 'questionsPerExam' satisfies PlanLimit },
      });
    }
    return _max.position ?? 0;
  }
}
