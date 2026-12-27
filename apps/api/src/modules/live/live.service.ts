import type {
  ClientEventAckData,
  RosterRow,
  SessionCounts,
  SessionMode,
  SessionState,
} from '@gradify/shared';
import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/appError';
import { ENV, type Env } from '../../config/env';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { Presence } from '../../realtime/presence';
import { stateAt } from '../exams/examStatus';
import { type FlagSummary, loadFlagSummaries } from '../integrity/flagSummary';
import {
  countRoster,
  LIVE_SESSION_SELECT,
  ROSTER_PARTICIPANT_SELECT,
  type RosterParticipantRow,
  toLiveSession,
  toRosterRow,
} from './live.serializer';

const PARTICIPANTS = {
  select: ROSTER_PARTICIPANT_SELECT,
  orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
} satisfies Prisma.ExamSession$participantsArgs;

/** A session's roster as the batcher sends it. */
export interface LiveRoster {
  sessionId: string;
  mode: SessionMode;
  /** At the time it was read. */
  state: SessionState;
  counts: SessionCounts;
  rows: RosterRow[];
}

/** The teacher's live view (docs/ARCHITECTURE.md, Live classroom). */
@Injectable()
export class LiveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly presence: Presence,
    @Inject(ENV) private readonly env: Pick<Env, 'APP_URL'>,
  ) {}

  /**
   * The `live:watch` ack: the session, its counts and every roster row. Only for the session's
   * owner; anyone else gets NOT_FOUND, never FORBIDDEN, so ids can't be probed.
   */
  async snapshot(userId: string, sessionId: string): Promise<ClientEventAckData['live:watch']> {
    const now = Date.now();
    const row = await this.prisma.examSession.findFirst({
      where: { id: sessionId, ownerId: userId },
      select: { ...LIVE_SESSION_SELECT, participants: PARTICIPANTS },
    });
    if (!row) throw new AppError('NOT_FOUND');
    const { participants, ...session } = row;
    const flags = await loadFlagSummaries(this.prisma, sessionId);
    const roster = this.rowsOf(participants, session.version.questionCount, flags);
    const joinUrl = new URL(`/j/${session.joinCode}`, this.env.APP_URL).href;
    return {
      session: toLiveSession(session, joinUrl, now),
      counts: countRoster(roster),
      roster,
      serverNow: now,
    };
  }

  /** Throws NOT_FOUND unless the user owns the session. */
  async assertOwner(userId: string, sessionId: string): Promise<void> {
    const owned = await this.prisma.examSession.count({
      where: { id: sessionId, ownerId: userId },
    });
    if (owned === 0) throw new AppError('NOT_FOUND');
  }

  /** Every roster row and the counts; null if the session is gone. */
  async loadRoster(sessionId: string): Promise<LiveRoster | null> {
    const now = Date.now();
    const [row, flags] = await Promise.all([
      this.prisma.examSession.findUnique({
        where: { id: sessionId },
        select: {
          mode: true,
          state: true,
          opensAt: true,
          closesAt: true,
          endsAt: true,
          createdAt: true,
          version: { select: { questionCount: true } },
          participants: PARTICIPANTS,
        },
      }),
      loadFlagSummaries(this.prisma, sessionId),
    ]);
    if (!row) return null;
    const rows = this.rowsOf(row.participants, row.version.questionCount, flags);
    return {
      sessionId,
      mode: row.mode,
      state: stateAt(row, now),
      counts: countRoster(rows),
      rows,
    };
  }

  private rowsOf(
    participants: RosterParticipantRow[],
    total: number,
    flags: ReadonlyMap<string, FlagSummary>,
  ): RosterRow[] {
    return participants.map((participant) =>
      toRosterRow(
        participant,
        total,
        this.presence.isConnected(participant.id),
        participant.attempt ? flags.get(participant.attempt.id) : undefined,
      ),
    );
  }
}
