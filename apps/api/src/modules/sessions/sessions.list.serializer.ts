import type { SessionListItem } from '@gradify/shared';
import type { Prisma } from '../../generated/prisma/client';
import { stateAt } from '../exams/examStatus';

export const SESSION_LIST_SELECT = {
  id: true,
  examId: true,
  mode: true,
  state: true,
  joinCode: true,
  opensAt: true,
  closesAt: true,
  startedAt: true,
  endsAt: true,
  pausedAt: true,
  endedAt: true,
  maxStudents: true,
  createdAt: true,
  exam: { select: { title: true, course: true } },
  _count: { select: { participants: true, attempts: { where: { status: 'submitted' } } } },
} as const satisfies Prisma.ExamSessionSelect;

export type SessionListRow = Prisma.ExamSessionGetPayload<{ select: typeof SESSION_LIST_SELECT }>;

const iso = (time: Date | null) => time?.toISOString() ?? null;

/**
 * One row of the sessions page, for the session's owner. The state is the one at `now`; an
 * ended session's code is released, so it is not sent.
 */
export function toSessionListItem(row: SessionListRow, now: number): SessionListItem {
  const state = stateAt(row, now);
  return {
    id: row.id,
    examId: row.examId,
    examTitle: row.exam.title,
    course: row.exam.course,
    mode: row.mode,
    state,
    joinCode: state === 'ended' ? null : row.joinCode,
    opensAt: iso(row.opensAt),
    closesAt: iso(row.closesAt),
    startedAt: iso(row.startedAt),
    endsAt: iso(row.endsAt),
    pausedAt: iso(row.pausedAt),
    endedAt: iso(row.endedAt),
    maxStudents: row.maxStudents,
    joinedCount: row._count.participants,
    submittedCount: row._count.attempts,
    createdAt: row.createdAt.toISOString(),
  };
}
