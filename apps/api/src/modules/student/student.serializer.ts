import type { StudentSessionInfo } from '@gradify/shared';
import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import { stateAt } from '../exams/examStatus';
import { ACCESS_SELECT } from './access';

/** Everything join and lookup read of a session. The snapshot never leaves this module. */
export const STUDENT_SESSION_SELECT = {
  ...ACCESS_SELECT,
  id: true,
  joinCode: true,
  mode: true,
  timeLimitSec: true,
  maxStudents: true,
  settings: true,
  version: { select: { questionCount: true, snapshot: true } },
  owner: { select: { name: true } },
} as const satisfies Prisma.ExamSessionSelect;

export type StudentSessionRow = Prisma.ExamSessionGetPayload<{
  select: typeof STUDENT_SESSION_SELECT;
}>;

// Only the title is read from the snapshot; the rest of it (answers included) is dropped here.
const snapshotTitleSchema = z.object({ title: z.string() });

/** The title of the exam version the session runs. */
export function examTitleOf(row: Pick<StudentSessionRow, 'version'>): string {
  return snapshotTitleSchema.parse(row.version.snapshot).title;
}

/**
 * The only builder of StudentSessionInfo (docs/SECURITY.md, Answer secrecy): the version's title
 * and question count, the teacher's name and the timing. Never settings, limits or answers.
 * The state is the one at `now`, not the stored one.
 */
export function toStudentSessionInfo(row: StudentSessionRow, now: number): StudentSessionInfo {
  return {
    sessionId: row.id,
    joinCode: row.joinCode,
    mode: row.mode,
    state: stateAt(row, now),
    examTitle: examTitleOf(row),
    teacherName: row.owner.name,
    questionCount: row.version.questionCount,
    timeLimitSec: row.timeLimitSec,
    opensAt: row.opensAt?.toISOString() ?? null,
    closesAt: row.closesAt?.toISOString() ?? null,
  };
}
