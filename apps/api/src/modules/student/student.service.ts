import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  type JoinRequest,
  type JoinResponse,
  LIVE_PARTICIPANT_COOKIE_HOURS,
  PARTICIPANT_COOKIE_GRACE_HOURS,
  type StudentSessionInfo,
  type StudentTokenResponse,
  toNameKey,
} from '@gradify/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { AppError } from '../../common/errors/appError';
import { ENV, type Env } from '../../config/env';
import { Prisma } from '../../generated/prisma/client';
import { reportError } from '../../lib/sentry';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import { Presence } from '../../realtime/presence';
import { RosterBatcher } from '../../realtime/rosterBatcher';
import { SocketHub } from '../../realtime/socketHub';
import { AttemptsService } from '../attempts/attempts.service';
import { TokensService } from '../auth/tokens';
import { stateAt } from '../exams/examStatus';
import { ACCESS_SELECT, accessExpired } from './access';
import { JOIN_MIN_RESPONSE_MS, JoinLimiter, withMinDuration } from './join.guard';
import {
  examTitleOf,
  STUDENT_SESSION_SELECT,
  type StudentSessionRow,
  toStudentSessionInfo,
} from './student.serializer';

const HOUR_MS = 3_600_000;
const MAX_USER_AGENT_LENGTH = 120;
const PARTICIPANT_TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** Sessions with one code that lookup checks the cookie against: one open, a few just ended. */
const MAX_CANDIDATE_SESSIONS = 10;

// Settings are written by PublishService; anything unreadable counts as the default (allowed).
const lateJoinSchema = z.object({ allowLateJoin: z.boolean().catch(true) }).catch({
  allowLateJoin: true,
});

/** Who is joining, from the request. */
export interface JoinClient {
  ip: string | undefined;
  userAgent: string | undefined;
  /** The raw participant token in this browser's cookie for that session, if any. */
  participantToken(sessionId: string): string | undefined;
}

export interface JoinResult {
  response: JoinResponse;
  /** The raw participant token for the cookie; only its hash is stored. */
  participantToken: string;
  cookieMaxAgeMs: number;
}

interface Joinable {
  session: StudentSessionRow;
  /** A live exam that has started and doesn't take late joiners. */
  closedToNewcomers: boolean;
}

interface Bound {
  participant: { id: string; name: string };
  raw: string;
  hash: string;
  /** Rebound to this device: the old device's sockets must go (participant:replaced). */
  replaced: boolean;
}

/** Joining without accounts (docs/ARCHITECTURE.md, Student access). */
@Injectable()
export class StudentService {
  private readonly logger = new Logger('StudentService');

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokensService,
    private readonly limiter: JoinLimiter,
    @Inject(ENV) private readonly env: Pick<Env, 'IP_HASH_SECRET'>,
    @Inject(JOIN_MIN_RESPONSE_MS) private readonly minResponseMs: number,
    private readonly presence: Presence,
    private readonly roster: RosterBatcher,
    private readonly attempts: AttemptsService,
    private readonly hub: SocketHub,
  ) {}

  /**
   * The "Exam found" step: refuses with the error the join would give, before a name. A browser
   * that already joined (its cookie holds a participant's token) gets its session while that
   * token works, past Closed and Full and until 24 h after it ended, so the score screen opens in
   * a new tab. A student moving to a new device has no cookie yet: while the teacher allows anyone
   * in the session to do that, Closed and Full don't stop lookup, and join checks the name.
   */
  lookup(code: string, client: Pick<JoinClient, 'participantToken'>): Promise<StudentSessionInfo> {
    return withMinDuration(this.minResponseMs, async () => {
      const now = Date.now();
      const mine = await this.joinedSession(code, client, now);
      if (mine) return toStudentSessionInfo(mine, now);
      const { session, closedToNewcomers } = await this.findJoinable(code, now);
      const full = !closedToNewcomers && (await this.isFull(this.prisma, session));
      if ((closedToNewcomers || full) && !(await this.rejoinOpen(session.id, now))) {
        throw closedToNewcomers ? new AppError('LATE_JOIN_OFF') : sessionFull(session);
      }
      return toStudentSessionInfo(session, now);
    });
  }

  join(input: JoinRequest, client: JoinClient): Promise<JoinResult> {
    return withMinDuration(this.minResponseMs, async () => {
      const now = Date.now();
      const joinable = await this.findJoinable(input.code, now);
      const { session } = joinable;
      const bound = await this.bind(joinable, input.name, client, now);
      // Committed: the old device's token no longer matches, so its sockets can't come back.
      if (bound.replaced) this.hub.replaceParticipant(bound.participant.id);
      await this.joinLate(bound.participant.id, session.id, now);
      // Committed: the teacher's roster shows the student (new or back on this device) within a
      // second, as waiting until their socket connects or the presence grace runs out.
      const identity = { sessionId: session.id, participantId: bound.participant.id };
      this.presence.seen(identity);
      this.roster.queue(identity.sessionId, identity.participantId);
      return {
        response: {
          participant: bound.participant,
          session: toStudentSessionInfo(session, now),
          accessToken: this.tokens.signStudent({
            participantId: bound.participant.id,
            sessionId: session.id,
            tokenHash: bound.hash,
          }),
        },
        participantToken: bound.raw,
        cookieMaxAgeMs: cookieMaxAgeMs(session, now),
      };
    });
  }

  /** A new student access token for the participant whose token is in the cookie. */
  async refreshToken(sessionId: string, raw: string | undefined): Promise<StudentTokenResponse> {
    if (!raw || !PARTICIPANT_TOKEN.test(raw)) throw new AppError('UNAUTHENTICATED');
    const participant = await this.prisma.participant.findFirst({
      where: { sessionId, tokenHash: this.tokens.hashToken(raw) },
      select: { id: true, tokenHash: true, session: { select: ACCESS_SELECT } },
    });
    if (!participant || accessExpired(participant.session, Date.now())) {
      throw new AppError('UNAUTHENTICATED');
    }
    return {
      accessToken: this.tokens.signStudent({
        participantId: participant.id,
        sessionId,
        tokenHash: participant.tokenHash,
      }),
    };
  }

  /** The session with this code if students may join it now. */
  private async findJoinable(code: string, now: number): Promise<Joinable> {
    const session = await this.prisma.examSession.findFirst({
      // At most one: join codes are unique among sessions that haven't ended.
      where: { joinCode: code, state: { not: 'ended' } },
      select: STUDENT_SESSION_SELECT,
    });
    if (!session) {
      // A code the teacher ended recently was real: say closed, and it is no wrong guess.
      if (await this.recentlyEnded(code, now)) throw new AppError('EXAM_CLOSED');
      await this.limiter.countWrongCode();
      throw new AppError('CODE_NOT_FOUND');
    }
    const state = stateAt(session, now);
    if (state === 'ended') throw new AppError('EXAM_CLOSED');
    if (state === 'scheduled') {
      throw new AppError('EXAM_NOT_OPEN', {
        details: {
          opensAt: session.opensAt?.toISOString() ?? null,
          examTitle: examTitleOf(session),
        },
      });
    }
    const started = state === 'running' || state === 'paused';
    const closedToNewcomers =
      session.mode === 'live' && started && !lateJoinSchema.parse(session.settings).allowLateJoin;
    return { session, closedToNewcomers };
  }

  /**
   * Finds or creates the participant for this name, under a lock on the session row so the cap
   * holds when many students join at once.
   */
  private async bind(
    { session, closedToNewcomers }: Joinable,
    name: string,
    client: JoinClient,
    now: number,
  ): Promise<Bound> {
    const nameKey = toNameKey(name);
    const device = {
      ipHash: client.ip ? this.hashIp(client.ip) : null,
      userAgentShort: client.userAgent?.slice(0, MAX_USER_AGENT_LENGTH) ?? null,
    };
    try {
      return await this.prisma.transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM exam_sessions WHERE id = ${session.id}::uuid FOR UPDATE`;
        const existing = await tx.participant.findUnique({
          where: { sessionId_nameKey: { sessionId: session.id, nameKey } },
          select: { id: true, name: true, tokenHash: true, rejoinAllowedUntil: true },
        });

        if (existing) {
          const cookie = client.participantToken(session.id);
          // Same device: the cookie holds this participant's token.
          if (cookie && sameHash(this.tokens.hashToken(cookie), existing.tokenHash)) {
            await tx.participant.update({
              where: { id: existing.id },
              // They are back on the device they had, so no other device needs to get in.
              data: { rejoinAllowedUntil: null, lastSeenAt: new Date(now) },
            });
            return {
              participant: pick(existing),
              raw: cookie,
              hash: existing.tokenHash,
              replaced: false,
            };
          }
          // Another device, while the teacher allows it: the old token stops working.
          if (existing.rejoinAllowedUntil && existing.rejoinAllowedUntil.getTime() > now) {
            const token = this.tokens.newSecretToken();
            await tx.participant.update({
              where: { id: existing.id },
              data: {
                tokenHash: token.hash,
                rejoinAllowedUntil: null,
                lastSeenAt: new Date(now),
                ...device,
              },
            });
            return {
              participant: pick(existing),
              raw: token.raw,
              hash: token.hash,
              replaced: true,
            };
          }
          throw new AppError('NAME_TAKEN');
        }

        if (closedToNewcomers) throw new AppError('LATE_JOIN_OFF');
        if (await this.isFull(tx, session)) throw sessionFull(session);

        const token = this.tokens.newSecretToken();
        const created = await tx.participant.create({
          data: { sessionId: session.id, name, nameKey, tokenHash: token.hash, ...device },
          select: { id: true, name: true },
        });
        // A late joiner of a running live exam gets their attempt once this commits (joinLate).
        return { participant: created, raw: token.raw, hash: token.hash, replaced: false };
      });
    } catch (error) {
      // The lock makes this unlikely; the unique index is the last word on names.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError('NAME_TAKEN', { cause: error });
      }
      throw error;
    }
  }

  /**
   * Late join (docs/ARCHITECTURE.md, Start): in a live exam that is running or paused, a
   * participant without an attempt gets one with `deadlineAt = endsAt`. Only participants this
   * join let in get here: newcomers when allowLateJoin is on, and anyone who joined before Start.
   * A failure doesn't undo the join, which has committed: reading the attempt tries again.
   */
  private async joinLate(participantId: string, sessionId: string, now: number): Promise<void> {
    try {
      await this.attempts.ensureLiveAttempt(participantId, sessionId, now);
    } catch (error) {
      this.logger.error({ err: error, sessionId }, 'Creating the late attempt failed');
      reportError(error, { method: 'POST', route: '/api/student/join' });
    }
  }

  private async isFull(db: Tx, session: StudentSessionRow): Promise<boolean> {
    const count = await db.participant.count({ where: { sessionId: session.id } });
    return count >= session.maxStudents;
  }

  /** Whether the teacher is letting someone in the session continue on another device now. */
  private async rejoinOpen(sessionId: string, now: number): Promise<boolean> {
    const count = await this.prisma.participant.count({
      where: { sessionId, rejoinAllowedUntil: { gt: new Date(now) } },
    });
    return count > 0;
  }

  /**
   * The session with this code that this browser joined, while its participant token still
   * works. Codes are reused once a session ends, so the ones that ended within the 24 h grace
   * count too; newest first.
   */
  private async joinedSession(
    code: string,
    client: Pick<JoinClient, 'participantToken'>,
    now: number,
  ): Promise<StudentSessionRow | null> {
    const candidates = await this.prisma.examSession.findMany({
      where: {
        joinCode: code,
        OR: [
          { state: { not: 'ended' } },
          { endedAt: { gte: new Date(now - PARTICIPANT_COOKIE_GRACE_HOURS * HOUR_MS) } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_CANDIDATE_SESSIONS,
      select: STUDENT_SESSION_SELECT,
    });
    for (const session of candidates) {
      if (accessExpired(session, now)) continue;
      if (await this.hasJoined(session.id, client.participantToken(session.id))) return session;
    }
    return null;
  }

  /** Whether this browser's participant cookie belongs to someone in the session. */
  private async hasJoined(sessionId: string, raw: string | undefined): Promise<boolean> {
    if (!raw || !PARTICIPANT_TOKEN.test(raw)) return false;
    const found = await this.prisma.participant.count({
      where: { sessionId, tokenHash: this.tokens.hashToken(raw) },
    });
    return found > 0;
  }

  /**
   * An ended session's code is released for reuse, so only one that ended within the cookie's
   * 24 h grace counts as "closed" rather than unknown.
   */
  private async recentlyEnded(code: string, now: number): Promise<boolean> {
    const ended = await this.prisma.examSession.count({
      where: {
        joinCode: code,
        state: 'ended',
        endedAt: { gte: new Date(now - PARTICIPANT_COOKIE_GRACE_HOURS * HOUR_MS) },
      },
    });
    return ended > 0;
  }

  /** Keyed, so the stored value can't be reversed by hashing every IPv4 address. */
  private hashIp(ip: string): string {
    return createHmac('sha256', this.env.IP_HASH_SECRET).update(ip).digest('hex');
  }
}

/**
 * Scheduled: until the window closes plus 24 h. Live sessions have no closing time, so 48 h
 * from joining.
 */
function cookieMaxAgeMs(session: StudentSessionRow, now: number): number {
  if (session.mode === 'scheduled' && session.closesAt) {
    return session.closesAt.getTime() + PARTICIPANT_COOKIE_GRACE_HOURS * HOUR_MS - now;
  }
  return LIVE_PARTICIPANT_COOKIE_HOURS * HOUR_MS;
}

/** The cap goes with the error, so the "Full" card can say how many students fit. */
const sessionFull = (session: StudentSessionRow) =>
  new AppError('SESSION_FULL', { details: { maxStudents: session.maxStudents } });

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}

const pick = ({ id, name }: { id: string; name: string }) => ({ id, name });
