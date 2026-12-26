import {
  type ClientEventAckData,
  type ClientEventPayload,
  type ClientIntegrityEventType,
  INTEGRITY_MERGE_MS,
  MAX_INTEGRITY_EVENTS_PER_ATTEMPT,
  type SessionSettings,
  sessionSettingsSchema,
} from '@gradify/shared';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AppError } from '../../common/errors/appError';
import type { Prisma } from '../../generated/prisma/client';
import { KeyedLock } from '../../lib/keyedLock';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import { RosterBatcher } from '../../realtime/rosterBatcher';
import { AttemptsService } from '../attempts/attempts.service';
import {
  countsAsViolation,
  longerDuration,
  reachedLimit,
  recordsType,
  sameEvent,
} from './integrityRules';

type IntegrityPayload = ClientEventPayload<'integrity:event'>;
type IntegrityAck = ClientEventAckData['integrity:event'];

const IGNORED: IntegrityAck = { ignored: true };

/** Attempts and types over the row limit whose last event is remembered. */
const OVERFLOW_SIZE = 1_000;

/** `integrity_events.details` of an event a browser reported. */
const clientDetailsSchema = z.object({ clientAt: z.number() });

/** What deciding whether an attempt is monitored right now needs. */
const CLOCK_SELECT = {
  status: true,
  deadlineAt: true,
  violationCount: true,
  session: { select: { pausedAt: true } },
} as const satisfies Prisma.AttemptSelect;
type ClockRow = Prisma.AttemptGetPayload<{ select: typeof CLOCK_SELECT }>;

/** A participant's attempt in progress, in a session with monitoring. */
export interface MonitoredAttempt {
  id: string;
  sessionId: string;
  participantId: string;
  settings: SessionSettings;
}

/** How two sockets of one participant differ. */
export type DeviceDifference = 'user_agent' | 'ip_address';

/** What recording two devices did. `paused`: nothing yet, ask again later. */
export type DevicesOutcome = 'recorded' | 'known' | 'paused' | 'closed';

interface Recorded {
  violationCount: number;
  /** A row was added or the count went up, so the teacher's roster row changed. */
  changed: boolean;
  /** Counted without a row, past the row limit. */
  overflowed: boolean;
}

/**
 * Monitoring on the server (docs/ARCHITECTURE.md, Monitoring): stores what the student's browser
 * reports, counts violations and submits a Strict exam at its limit. DevicesService finds the
 * events only the server can see.
 */
@Injectable()
export class IntegrityService {
  /**
   * Past the row limit there is no row to compare with, so the client time of the last counted
   * event per attempt and type is kept here: its return or resend isn't counted twice.
   */
  private readonly overflow = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly lock: KeyedLock,
    private readonly attempts: AttemptsService,
    private readonly roster: RosterBatcher,
  ) {}

  /**
   * integrity:event. Checks, in this order: this participant's attempt (NOT_FOUND), in progress
   * (ATTEMPT_SUBMITTED), then `ignored` when nothing is monitored: Off, a full-screen event
   * outside Strict, a paused session or a passed deadline.
   */
  async record(participantId: string, payload: IntegrityPayload): Promise<IntegrityAck> {
    const { attemptId, type } = payload;
    const attempt = await this.prisma.attempt.findFirst({
      where: { id: attemptId, participantId },
      select: {
        ...CLOCK_SELECT,
        sessionId: true,
        session: { select: { pausedAt: true, settings: true } },
      },
    });
    if (!attempt) throw new AppError('NOT_FOUND');
    if (attempt.status !== 'in_progress') throw new AppError('ATTEMPT_SUBMITTED');
    const settings = sessionSettingsSchema.parse(attempt.session.settings);
    if (!recordsType(settings.monitoring, type) || !clockRuns(attempt)) return IGNORED;

    // The attempt's lock, so parallel events queue here instead of holding connections.
    const recorded = await this.lock.run(`attempt:${attemptId}`, async () => {
      const outcome = await this.prisma.transaction((tx) => this.store(tx, payload));
      if (outcome?.overflowed) this.rememberOverflow(attemptId, type, payload.at);
      return outcome;
    });
    if (!recorded) return IGNORED;
    if (recorded.changed) this.roster.queue(attempt.sessionId, participantId);

    const { violationCount } = recorded;
    // Also for a merged event: a resend finishes the submit if the server stopped before it.
    if (!countsAsViolation(type) || !reachedLimit(settings, violationCount)) {
      return { violationCount, autoSubmitted: false };
    }
    // Outside the lock above: finalize takes the same one. Submitted in between: it changes
    // nothing and returns the stored result, whose reason says who was first.
    const { result } = await this.attempts.finalize(attemptId, 'violations');
    return { violationCount, autoSubmitted: result.reason === 'violations' };
  }

  /** The participant's attempt, if it is in progress and its session is monitored. */
  async monitoredAttempt(participantId: string): Promise<MonitoredAttempt | null> {
    const attempt = await this.prisma.attempt.findUnique({
      where: { participantId },
      select: {
        id: true,
        status: true,
        sessionId: true,
        session: { select: { settings: true } },
      },
    });
    if (attempt?.status !== 'in_progress') return null;
    const settings = sessionSettingsSchema.parse(attempt.session.settings);
    if (settings.monitoring === 'off') return null;
    return { id: attempt.id, sessionId: attempt.sessionId, participantId, settings };
  }

  /**
   * Logs `multiple_devices`, once per attempt and pair, so reconnects don't pile up rows. It is
   * never counted as a violation. `pairHash` is keyed: no IP address or user agent is stored.
   */
  async recordDevices(
    attempt: Pick<MonitoredAttempt, 'id' | 'sessionId' | 'participantId'>,
    difference: DeviceDifference,
    pairHash: string,
  ): Promise<DevicesOutcome> {
    const outcome = await this.lock.run(`attempt:${attempt.id}`, () =>
      this.prisma.transaction(async (tx): Promise<DevicesOutcome> => {
        const row = await lockAttempt(tx, attempt.id);
        if (row?.status !== 'in_progress') return 'closed';
        if (row.session.pausedAt) return 'paused';
        if (!clockRuns(row)) return 'closed';
        const known = await tx.integrityEvent.count({
          where: {
            attemptId: attempt.id,
            type: 'multiple_devices',
            details: { path: ['pairHash'], equals: pairHash },
          },
        });
        if (known > 0 || (await isFull(tx, attempt.id))) return 'known';
        await tx.integrityEvent.create({
          data: {
            attemptId: attempt.id,
            type: 'multiple_devices',
            at: new Date(),
            details: { difference, pairHash },
          },
        });
        return 'recorded';
      }),
    );
    if (outcome === 'recorded') this.roster.queue(attempt.sessionId, attempt.participantId);
    return outcome;
  }

  /** Merges or adds the event with the attempt's row locked. Null when it is ignored after all. */
  private async store(tx: Tx, payload: IntegrityPayload): Promise<Recorded | null> {
    const { attemptId, type, at, durationMs } = payload;
    const row = await lockAttempt(tx, attemptId);
    // Submitted or paused since the checks.
    if (row?.status !== 'in_progress') throw new AppError('ATTEMPT_SUBMITTED');
    if (!clockRuns(row)) return null;

    const same = await this.findSame(tx, payload);
    if (same) {
      const duration = longerDuration(same.durationMs, durationMs);
      if (duration !== null) {
        await tx.integrityEvent.update({
          where: { id: same.id },
          data: { durationMs: duration },
        });
      }
      return { violationCount: row.violationCount, changed: false, overflowed: false };
    }

    const counted = countsAsViolation(type);
    const full = await isFull(tx, attemptId);
    if (full && this.isLastOverflow(attemptId, type, at)) {
      return { violationCount: row.violationCount, changed: false, overflowed: false };
    }
    if (!full) {
      await tx.integrityEvent.create({
        data: {
          attemptId,
          type,
          // Server time, like every time a teacher sees. The client's only tells events apart.
          at: new Date(),
          durationMs: durationMs ?? null,
          details: { clientAt: at },
        },
      });
    }
    if (counted) {
      await tx.attempt.update({
        where: { id: attemptId },
        data: { violationCount: { increment: 1 } },
      });
    }
    return {
      violationCount: row.violationCount + (counted ? 1 : 0),
      changed: counted || !full,
      overflowed: counted && full,
    };
  }

  /** The stored event this one repeats, if any. */
  private async findSame(tx: Tx, { attemptId, type, at }: IntegrityPayload) {
    if (type === 'fullscreen_unsupported') {
      // Once per attempt: every reload finds out again.
      return tx.integrityEvent.findFirst({
        where: { attemptId, type },
        select: { id: true, durationMs: true },
      });
    }
    const near = await tx.integrityEvent.findMany({
      where: {
        attemptId,
        type,
        AND: [
          { details: { path: ['clientAt'], gt: at - INTEGRITY_MERGE_MS } },
          { details: { path: ['clientAt'], lt: at + INTEGRITY_MERGE_MS } },
        ],
      },
      select: { id: true, durationMs: true, details: true },
    });
    return sameEvent(
      near.map(({ id, durationMs, details }) => ({
        id,
        durationMs,
        clientAt: clientDetailsSchema.parse(details).clientAt,
      })),
      at,
    );
  }

  private isLastOverflow(attemptId: string, type: ClientIntegrityEventType, at: number): boolean {
    const last = this.overflow.get(`${attemptId}:${type}`);
    return last !== undefined && Math.abs(last - at) < INTEGRITY_MERGE_MS;
  }

  private rememberOverflow(attemptId: string, type: ClientIntegrityEventType, at: number): void {
    const key = `${attemptId}:${type}`;
    // Maps keep insertion order: the key goes to the end, and the oldest drops out.
    this.overflow.delete(key);
    this.overflow.set(key, at);
    if (this.overflow.size <= OVERFLOW_SIZE) return;
    const [oldest] = this.overflow.keys();
    if (oldest !== undefined) this.overflow.delete(oldest);
  }
}

/** Locks the attempt until the transaction ends, then reads it: what a finalize left behind. */
async function lockAttempt(tx: Tx, attemptId: string): Promise<ClockRow | null> {
  await tx.$queryRaw`SELECT id FROM attempts WHERE id = ${attemptId}::uuid FOR UPDATE`;
  return tx.attempt.findUnique({ where: { id: attemptId }, select: CLOCK_SELECT });
}

/** The attempt has as many rows as it may, which protects the free database. */
async function isFull(tx: Tx, attemptId: string): Promise<boolean> {
  const rows = await tx.integrityEvent.count({ where: { attemptId } });
  return rows >= MAX_INTEGRITY_EVENTS_PER_ATTEMPT;
}

/**
 * Not paused and before the deadline. During the grace only answers still count: the scheduler
 * is about to submit with `time_up`.
 */
function clockRuns({ deadlineAt, session }: Pick<ClockRow, 'deadlineAt' | 'session'>): boolean {
  return deadlineAt !== null && !session.pausedAt && Date.now() < deadlineAt.getTime();
}
