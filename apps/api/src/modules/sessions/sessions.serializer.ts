import { type SessionDTO, sessionSettingsSchema } from '@gradify/shared';
import type { Prisma } from '../../generated/prisma/client';
import { stateAt } from '../exams/examStatus';

export const SESSION_SELECT = {
  id: true,
  examId: true,
  mode: true,
  state: true,
  joinCode: true,
  opensAt: true,
  closesAt: true,
  endsAt: true,
  timeLimitSec: true,
  maxStudents: true,
  settings: true,
  createdAt: true,
  version: { select: { versionNo: true } },
} as const satisfies Prisma.ExamSessionSelect;

export type SessionRow = Prisma.ExamSessionGetPayload<{ select: typeof SESSION_SELECT }>;

/** For the session's owner only. The state is the one at `now`, not the stored one. */
export function toSessionDTO(row: SessionRow, now: number): SessionDTO {
  return {
    id: row.id,
    examId: row.examId,
    versionNo: row.version.versionNo,
    mode: row.mode,
    state: stateAt(row, now),
    joinCode: row.joinCode,
    opensAt: row.opensAt?.toISOString() ?? null,
    closesAt: row.closesAt?.toISOString() ?? null,
    timeLimitSec: row.timeLimitSec,
    maxStudents: row.maxStudents,
    settings: sessionSettingsSchema.parse(row.settings),
    createdAt: row.createdAt.toISOString(),
  };
}
