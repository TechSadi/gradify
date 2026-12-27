import {
  type LiveSession,
  type RosterRow,
  type SessionCounts,
  sessionSettingsSchema,
} from '@gradify/shared';
import type { Prisma } from '../../generated/prisma/client';
import { stateAt } from '../exams/examStatus';
import { type FlagSummary, flagCountOf, NO_FLAGS } from '../integrity/flagSummary';
import { examTitleOf } from '../student/student.serializer';
import { rosterStatus } from './rosterStatus';

/** Everything the live view's session reads. The snapshot gives the title only. */
export const LIVE_SESSION_SELECT = {
  id: true,
  mode: true,
  state: true,
  joinCode: true,
  timeLimitSec: true,
  startedAt: true,
  endsAt: true,
  pausedAt: true,
  opensAt: true,
  closesAt: true,
  maxStudents: true,
  settings: true,
  createdAt: true,
  version: { select: { questionCount: true, snapshot: true } },
} as const satisfies Prisma.ExamSessionSelect;

export type LiveSessionRow = Prisma.ExamSessionGetPayload<{ select: typeof LIVE_SESSION_SELECT }>;

/** A cleared blank is stored as `{ text: '' }` and doesn't count as answered. */
const ANSWERED = {
  NOT: { response: { equals: { text: '' } } },
} as const satisfies Prisma.AnswerWhereInput;

/**
 * One roster row's data: progress counts, never the answers themselves (teachers never see
 * per-question answers, docs/SECURITY.md). The flags come apart, from loadFlagSummaries.
 */
export const ROSTER_PARTICIPANT_SELECT = {
  id: true,
  name: true,
  joinedAt: true,
  attempt: {
    select: {
      id: true,
      status: true,
      score: true,
      submittedAt: true,
      violationCount: true,
      _count: { select: { answers: { where: ANSWERED } } },
    },
  },
} as const satisfies Prisma.ParticipantSelect;

export type RosterParticipantRow = Prisma.ParticipantGetPayload<{
  select: typeof ROSTER_PARTICIPANT_SELECT;
}>;

const ms = (date: Date | null): number | null => date?.getTime() ?? null;

/** The teacher's view of a session; the state is the one at `now`. Never sent to students. */
export function toLiveSession(row: LiveSessionRow, joinUrl: string, now: number): LiveSession {
  return {
    id: row.id,
    examTitle: examTitleOf(row),
    mode: row.mode,
    state: stateAt(row, now),
    joinCode: row.joinCode,
    joinUrl,
    questionCount: row.version.questionCount,
    timeLimitSec: row.timeLimitSec,
    startedAt: ms(row.startedAt),
    endsAt: ms(row.endsAt),
    pausedAt: ms(row.pausedAt),
    opensAt: ms(row.opensAt),
    closesAt: ms(row.closesAt),
    maxStudents: row.maxStudents,
    settings: sessionSettingsSchema.parse(row.settings),
  };
}

/**
 * One student in the roster. `total` is the version's question count and `flags` the attempt's
 * summary, if it has any flags.
 */
export function toRosterRow(
  row: RosterParticipantRow,
  total: number,
  connected: boolean,
  flags: FlagSummary = NO_FLAGS,
): RosterRow {
  const { attempt } = row;
  const status = rosterStatus(attempt?.status ?? null, connected);
  return {
    participantId: row.id,
    name: row.name,
    joinedAt: row.joinedAt.getTime(),
    status,
    answered: attempt?._count.answers ?? 0,
    total,
    score: attempt?.status === 'submitted' && attempt.score ? attempt.score.toNumber() : null,
    submittedAt: attempt?.status === 'submitted' ? ms(attempt.submittedAt) : null,
    flagCount: flagCountOf(attempt?.violationCount ?? 0, flags),
    lastFlag: flags.lastFlag,
    noFullscreen: flags.noFullscreen,
  };
}

/**
 * The counts on every roster message. `joined` is every participant (the same rule as the cap);
 * the others count rows by status, and `flagged` the students with at least one flag
 * (a violation or another device).
 */
export function countRoster(rows: readonly RosterRow[]): SessionCounts {
  const counts: SessionCounts = {
    joined: rows.length,
    waiting: 0,
    answering: 0,
    submitted: 0,
    disconnected: 0,
    flagged: 0,
  };
  for (const row of rows) {
    counts[row.status]++;
    if (row.flagCount > 0) counts.flagged++;
  }
  return counts;
}
