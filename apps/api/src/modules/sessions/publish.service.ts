import {
  CLOSES_IN_PAST_MESSAGE,
  GRACE_SEC,
  MAX_STUDENTS_PER_SESSION,
  PUBLISH_RATE_LIMIT,
  type PublishExamInput,
  type PublishResult,
  type SessionSettings,
  validateExam,
  type ValidationErrorDetail,
} from '@gradify/shared';
import { Inject, Injectable } from '@nestjs/common';
import { toString as toQrCode } from 'qrcode';
import { AppError } from '../../common/errors/appError';
import { refuseIfOver } from '../../common/guards/rateLimit.guard';
import { ENV, type Env } from '../../config/env';
import type { Prisma } from '../../generated/prisma/client';
import { createJoinCode } from '../../lib/ids';
import { RATE_LIMIT_STORE, type RateLimitStore, rateLimitKey } from '../../lib/redis';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import { DeadlineScheduler } from '../../realtime/deadlineScheduler';
import { AuditService } from '../audit/audit.service';
import { createVersionData } from '../exams/examVersion';
import { QUESTION_SELECT, toQuestionDTO } from '../questions/questions.serializer';
import { SESSION_SELECT, type SessionRow, toSessionDTO } from './sessions.serializer';

const JOIN_CODE_TRIES = 10;

const DRAFT_SELECT = {
  id: true,
  title: true,
  instructions: true,
  timeLimitSec: true,
  draftRevision: true,
  lastPublishedRevision: true,
  currentVersionId: true,
  questions: { select: QUESTION_SELECT, orderBy: { position: 'asc' } },
} as const satisfies Prisma.ExamSelect;
type DraftRow = Prisma.ExamGetPayload<{ select: typeof DRAFT_SELECT }>;

/** Turns a draft into an immutable version, and the version into a session students can join. */
@Injectable()
export class PublishService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
    @Inject(ENV) private readonly env: Pick<Env, 'APP_URL'>,
    private readonly scheduler: DeadlineScheduler,
  ) {}

  async publish(ownerId: string, examId: string, input: PublishExamInput): Promise<PublishResult> {
    const { max, windowMs } = PUBLISH_RATE_LIMIT;
    refuseIfOver(await this.store.hit(rateLimitKey('publish', ownerId), max, windowMs));

    const now = new Date();
    const session = await this.prisma.transaction(async (tx) => {
      const draft = await this.lockDraft(tx, ownerId, examId);
      refuseIfClosed(input, now);
      // TODO(phase 6): refuse past the plan's published exams per month (LIMIT_REACHED).
      const versionId = await this.versionFor(tx, ownerId, draft, now);
      const created = await this.createSession(tx, ownerId, examId, versionId, input);
      await tx.exam.updateMany({
        where: { id: examId, ownerId },
        data: {
          status: 'published',
          currentVersionId: versionId,
          lastPublishedRevision: draft.draftRevision,
          defaultSettings: { mode: input.mode, ...input.settings },
        },
      });
      await this.recordPublish(tx, ownerId, created);
      return created;
    });

    // A scheduled window ends on time even when no student ever comes (ARCHITECTURE, The clock).
    if (session.mode === 'scheduled' && session.closesAt) {
      this.scheduler.armWindowClose(session.id, session.closesAt.getTime());
    }
    const joinUrl = new URL(`/j/${session.joinCode}`, this.env.APP_URL).href;
    return {
      session: toSessionDTO(session, now.getTime()),
      joinUrl,
      qrSvg: await toQrCode(joinUrl, { type: 'svg', color: { dark: '#253041', light: '#ffffff' } }),
    };
  }

  /**
   * The lock makes edits and other publishes of this exam wait. Not touchDraft: publishing is not
   * an edit, and bumping the revision would create a needless version.
   */
  private async lockDraft(tx: Tx, ownerId: string, examId: string): Promise<DraftRow> {
    const locked = await tx.$queryRaw<unknown[]>`
      SELECT id FROM exams WHERE id = ${examId}::uuid AND owner_id = ${ownerId}::uuid FOR UPDATE`;
    if (locked.length === 0) throw new AppError('NOT_FOUND');
    return tx.exam.findFirstOrThrow({ where: { id: examId, ownerId }, select: DRAFT_SELECT });
  }

  /** The current version if the draft hasn't changed since, else a new one. */
  private async versionFor(tx: Tx, ownerId: string, draft: DraftRow, now: Date): Promise<string> {
    const content = { ...draft, questions: draft.questions.map(toQuestionDTO) };
    const { ok, issues } = validateExam(content);
    if (!ok) throw new AppError('EXAM_INVALID', { details: { issues } });

    if (draft.currentVersionId && draft.draftRevision === draft.lastPublishedRevision) {
      return draft.currentVersionId;
    }
    const last = await tx.examVersion.aggregate({
      where: { examId: draft.id },
      _max: { versionNo: true },
    });
    const { id } = await tx.examVersion.create({
      data: {
        ...createVersionData(content),
        examId: draft.id,
        versionNo: (last._max.versionNo ?? 0) + 1,
        publishedBy: ownerId,
      },
      select: { id: true },
    });
    const period = now.toISOString().slice(0, 7);
    await tx.usageCounter.upsert({
      where: { userId_period: { userId: ownerId, period } },
      create: { userId: ownerId, period, examsPublished: 1 },
      update: { examsPublished: { increment: 1 } },
    });
    return id;
  }

  private async createSession(
    tx: Tx,
    ownerId: string,
    examId: string,
    versionId: string,
    input: PublishExamInput,
  ): Promise<SessionRow> {
    const start =
      input.mode === 'live'
        ? ({ state: 'lobby' } as const)
        : ({
            state: 'scheduled',
            opensAt: new Date(input.opensAt),
            closesAt: new Date(input.closesAt),
          } as const);

    for (let tries = 0; tries < JOIN_CODE_TRIES; tries++) {
      const [created] = await tx.examSession.createManyAndReturn({
        data: {
          examId,
          versionId,
          ownerId,
          mode: input.mode,
          ...start,
          joinCode: createJoinCode(),
          timeLimitSec: input.timeLimitSec,
          settings: { ...toSessionSettings(input.settings) },
          maxStudents: MAX_STUDENTS_PER_SESSION,
        },
        // Creates nothing when the code is taken. An error would end the transaction.
        skipDuplicates: true,
        select: SESSION_SELECT,
      });
      if (created) return created;
    }
    throw new Error(`No free join code after ${JOIN_CODE_TRIES} tries`);
  }

  private async recordPublish(tx: Tx, ownerId: string, session: SessionRow): Promise<void> {
    const actor = { actorType: 'teacher', actorId: ownerId } as const;
    const { examId, mode } = session;
    const { versionNo } = session.version;
    await this.audit.record(tx, {
      ...actor,
      action: 'exam.published',
      targetType: 'exam',
      targetId: examId,
      metadata: { versionNo },
    });
    await this.audit.record(tx, {
      ...actor,
      action: 'session.created',
      targetType: 'session',
      targetId: session.id,
      metadata: { examId, versionNo, mode },
    });
  }
}

function refuseIfClosed(input: PublishExamInput, now: Date): void {
  if (input.mode === 'live' || Date.parse(input.closesAt) > now.getTime()) return;
  const details: ValidationErrorDetail[] = [{ path: 'closesAt', message: CLOSES_IN_PAST_MESSAGE }];
  throw new AppError('VALIDATION_ERROR', { details });
}

/** The teacher's choices and what is always on. */
function toSessionSettings(choices: PublishExamInput['settings']): SessionSettings {
  return {
    ...choices,
    strictAutoSubmitAfter: choices.monitoring === 'strict' ? choices.strictAutoSubmitAfter : null,
    autoSubmitAtZero: true,
    oneMinuteSound: true,
    showScoreAfterSubmit: true,
    graceSec: GRACE_SEC,
  };
}
