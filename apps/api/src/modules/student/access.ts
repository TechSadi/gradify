import { PARTICIPANT_COOKIE_GRACE_HOURS } from '@gradify/shared';
import type { Prisma } from '../../generated/prisma/client';
import { type SessionForStatus, stateAt } from '../exams/examStatus';

const HOUR_MS = 3_600_000;
const GRACE_MS = PARTICIPANT_COOKIE_GRACE_HOURS * HOUR_MS;

/** What deciding whether a student may still use the session needs. */
export const ACCESS_SELECT = {
  state: true,
  opensAt: true,
  closesAt: true,
  endsAt: true,
  endedAt: true,
  createdAt: true,
} as const satisfies Prisma.ExamSessionSelect;

export type AccessRow = SessionForStatus & { endedAt: Date | null };

/**
 * When the session ended, counting a window that closed or a timer that ran out before the
 * stored state caught up. Null while it hasn't ended.
 */
export function endedAtOf(session: AccessRow, now: number): Date | null {
  if (stateAt(session, now) !== 'ended') return null;
  return session.endedAt ?? session.closesAt ?? session.endsAt ?? new Date(now);
}

/**
 * Participant tokens and student access tokens work until 24 h after the session ends
 * (docs/SECURITY.md, Student access), so a student can still read their score.
 */
export function accessExpired(session: AccessRow, now: number): boolean {
  const ended = endedAtOf(session, now);
  return ended !== null && now >= ended.getTime() + GRACE_MS;
}
