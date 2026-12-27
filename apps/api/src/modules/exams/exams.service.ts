import {
  copyTitle,
  type CreateExamInput,
  type Delivery,
  type DuplicateExamInput,
  type ExamDetailDTO,
  type ExamDTO,
  type ListExamsQuery,
  type UpdateExamInput,
} from '@gradify/shared';
import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/appError';
import { definedOnly } from '../../lib/definedOnly';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { LimitsService } from '../limits/limits.service';
import { StorageCleanup } from '../users/storageCleanup';
import { QUESTION_COPY_SELECT, toQuestionCopy } from '../questions/questions.serializer';
import { EXAM_DETAIL_SELECT, EXAM_SELECT, toExamDetailDTO, toExamDTO } from './exams.serializer';
import { isActive, stateAt } from './examStatus';

/** Every method takes the signed-in teacher and answers NOT_FOUND for anyone else's exam. */
@Injectable()
export class ExamsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: LimitsService,
    private readonly storageCleanup: StorageCleanup,
    private readonly audit: AuditService,
  ) {}

  async create(ownerId: string, input: CreateExamInput): Promise<ExamDTO> {
    const exam = await this.prisma.exam.create({
      data: {
        ownerId,
        title: input.title,
        course: input.course ?? null,
        instructions: input.instructions ?? null,
        timeLimitSec: input.timeLimitSec,
      },
      select: EXAM_SELECT,
    });
    return toExamDTO(exam, Date.now());
  }

  /** Last edited first. The status depends on the clock, so it is worked out here, not in SQL. */
  async list(ownerId: string, { status }: ListExamsQuery): Promise<ExamDTO[]> {
    const exams = await this.prisma.exam.findMany({
      where: { ownerId },
      select: EXAM_SELECT,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    });
    const now = Date.now();
    return exams
      .map((exam) => toExamDTO(exam, now))
      .filter((exam) => status === undefined || exam.status === status);
  }

  async get(ownerId: string, id: string): Promise<ExamDetailDTO> {
    const exam = await this.prisma.exam.findFirst({
      where: { id, ownerId },
      select: EXAM_DETAIL_SELECT,
    });
    if (!exam) throw new AppError('NOT_FOUND');
    return toExamDetailDTO(exam, Date.now());
  }

  update(ownerId: string, id: string, changes: UpdateExamInput): Promise<ExamDTO> {
    return this.prisma.transaction(async (tx) => {
      await this.touchDraft(tx, ownerId, id, changes);
      const exam = await tx.exam.findFirstOrThrow({ where: { id, ownerId }, select: EXAM_SELECT });
      return toExamDTO(exam, Date.now());
    });
  }

  /**
   * Keeps the other session settings. Not a touchDraft edit: delivery is not part of a version,
   * so changing it must not make publishing create a new one.
   */
  async setDelivery(ownerId: string, id: string, delivery: Delivery): Promise<void> {
    const count = await this.prisma.$executeRaw`
      UPDATE exams
      SET default_settings = default_settings || ${JSON.stringify(delivery)}::jsonb,
          updated_at = now()
      WHERE id = ${id}::uuid AND owner_id = ${ownerId}::uuid`;
    if (count === 0) throw new AppError('NOT_FOUND');
  }

  /**
   * Deletes the exam with its versions, sessions, results and imports, unless students may be in
   * it. Its import files leave the storage count in the same transaction and B2 after the commit.
   */
  async delete(ownerId: string, id: string): Promise<void> {
    const jobIds = await this.prisma.purge(async (tx) => {
      // Locks the exam, so nothing is published while it goes.
      await this.touchDraft(tx, ownerId, id);
      const sessions = await tx.examSession.findMany({
        where: { examId: id, ownerId, state: { not: 'ended' } },
        select: { state: true, opensAt: true, closesAt: true, endsAt: true, createdAt: true },
      });
      const now = Date.now();
      if (sessions.some((session) => isActive(stateAt(session, now)))) {
        throw new AppError('EXAM_IN_USE');
      }
      const jobs = await tx.importJob.findMany({
        where: { examId: id, ownerId },
        select: { id: true, fileSize: true },
      });
      const bytes = jobs.reduce((sum, job) => sum + job.fileSize, 0);
      // Storage counts every period's bytes, so taking them off this period's row frees them.
      if (bytes > 0) await this.limits.consume(tx, ownerId, 'storageBytes', -bytes);
      await tx.exam.deleteMany({ where: { id, ownerId } });
      await this.audit.record(tx, {
        actorType: 'teacher',
        actorId: ownerId,
        action: 'exam.deleted',
        targetType: 'exam',
        targetId: id,
      });
      return jobs.map((job) => job.id);
    });
    this.storageCleanup.scheduleImportPurge(ownerId, jobIds);
  }

  /**
   * A new draft with the same content, apart from `changes`. Versions, sessions and results stay
   * with the original.
   */
  duplicate(ownerId: string, id: string, changes: DuplicateExamInput = {}): Promise<ExamDTO> {
    return this.prisma.transaction(async (tx) => {
      const original = await tx.exam.findFirst({
        where: { id, ownerId },
        select: {
          title: true,
          course: true,
          instructions: true,
          timeLimitSec: true,
          defaultSettings: true,
          questions: { select: QUESTION_COPY_SELECT, orderBy: { position: 'asc' } },
        },
      });
      if (!original) throw new AppError('NOT_FOUND');

      const { questions, title, defaultSettings, ...details } = original;
      const copy = await tx.exam.create({
        data: {
          ...details,
          ownerId,
          title: copyTitle(title),
          ...definedOnly(changes),
          defaultSettings: defaultSettings ?? {},
          questions: {
            createMany: {
              data: questions.map((question, index) => ({
                ...toQuestionCopy(question),
                position: index + 1,
              })),
            },
          },
        },
        select: EXAM_SELECT,
      });
      return toExamDTO(copy, Date.now());
    });
  }

  /**
   * Every edit of an exam or its questions starts here, inside its transaction. One UPDATE checks
   * the owner, bumps the revision that publishing compares, and locks the exam until the
   * transaction ends, so edits of one exam never interleave.
   */
  async touchDraft(
    tx: Tx,
    ownerId: string,
    id: string,
    changes: UpdateExamInput = {},
  ): Promise<void> {
    const { count } = await tx.exam.updateMany({
      where: { id, ownerId },
      data: { ...definedOnly(changes), draftRevision: { increment: 1 } },
    });
    if (count === 0) throw new AppError('NOT_FOUND');
  }
}
