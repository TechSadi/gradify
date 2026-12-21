import {
  PUBLISH_RATE_LIMIT,
  type PublishResult,
  SESSION_LIST_PAST_LIMIT,
  type SessionListDTO,
} from '@gradify/shared';
import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/appError';
import { refuseIfOver } from '../../common/guards/rateLimit.guard';
import { ENV, type Env } from '../../config/env';
import type { Prisma } from '../../generated/prisma/client';
import { RATE_LIMIT_STORE, type RateLimitStore, rateLimitKey } from '../../lib/redis';
import { PrismaService } from '../../prisma/prisma.service';
import { SocketHub } from '../../realtime/socketHub';
import { AuditService } from '../audit/audit.service';
import { createSessionRow, toPublishResult } from './sessionFactory';
import { SESSION_LIST_SELECT, toSessionListItem } from './sessions.list.serializer';

export const SCHEDULED_RUN_AGAIN_MESSAGE = 'Pick a new window to run a scheduled exam again.';
const NO_VERSION_MESSAGE = 'Publish this exam again to run it.';

/** The sessions page and Run again. Every query is limited to the signed-in teacher. */
@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
    @Inject(ENV) private readonly env: Pick<Env, 'APP_URL'>,
    private readonly hub: SocketHub,
  ) {}

  /** Every session not ended (newest first), then the latest ended ones. */
  async list(ownerId: string, now = Date.now()): Promise<SessionListDTO> {
    // One at a time, like the dashboard: each is quick.
    const current = await this.prisma.examSession.findMany({
      where: { ownerId, state: { not: 'ended' } },
      select: SESSION_LIST_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const past = await this.prisma.examSession.findMany({
      where: { ownerId, state: 'ended' },
      select: SESSION_LIST_SELECT,
      orderBy: [{ endedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      take: SESSION_LIST_PAST_LIMIT,
    });
    return {
      sessions: [...current, ...past].map((row) => toSessionListItem(row, now)),
      serverNow: now,
    };
  }

  /**
   * Run again: a new lobby of a live session's exam, on the exam's current version, with the
   * same settings, time limit and capacity, and a fresh code. A scheduled session needs a new
   * window, so it is published again instead. Shares the publish limit.
   */
  async duplicate(ownerId: string, sessionId: string): Promise<PublishResult> {
    const { max, windowMs } = PUBLISH_RATE_LIMIT;
    refuseIfOver(await this.store.hit(rateLimitKey('publish', ownerId), max, windowMs));

    const now = Date.now();
    const session = await this.prisma.transaction(async (tx) => {
      const source = await tx.examSession.findFirst({
        where: { id: sessionId, ownerId },
        select: {
          id: true,
          mode: true,
          timeLimitSec: true,
          settings: true,
          maxStudents: true,
          exam: { select: { id: true, ownerId: true, currentVersionId: true } },
        },
      });
      if (!source || source.exam.ownerId !== ownerId) throw new AppError('NOT_FOUND');
      if (source.mode === 'scheduled') {
        throw new AppError('INVALID_TRANSITION', { message: SCHEDULED_RUN_AGAIN_MESSAGE });
      }
      const versionId = source.exam.currentVersionId;
      if (!versionId) throw new AppError('INVALID_TRANSITION', { message: NO_VERSION_MESSAGE });

      const created = await createSessionRow(tx, {
        ownerId,
        examId: source.exam.id,
        versionId,
        mode: 'live',
        start: { state: 'lobby' },
        timeLimitSec: source.timeLimitSec,
        // Stored by a publish, so already complete (sessionSettingsSchema).
        settings: source.settings as Prisma.InputJsonObject,
        maxStudents: source.maxStudents,
      });
      await this.audit.record(tx, {
        actorType: 'teacher',
        actorId: ownerId,
        action: 'session.created',
        targetType: 'session',
        targetId: created.id,
        metadata: {
          examId: created.examId,
          versionNo: created.version.versionNo,
          mode: created.mode,
          duplicatedFrom: source.id,
        },
      });
      return created;
    });

    this.hub.toTeacher(ownerId).emit('sessions:changed', { sessionId: session.id });
    return toPublishResult(session, now, this.env.APP_URL);
  }
}
