import { deliveryOf, type ExamDetailDTO, type ExamDTO } from '@gradify/shared';
import type { Prisma } from '../../generated/prisma/client';
import { QUESTION_SELECT, toQuestionDTO } from '../questions/questions.serializer';
import { pickSession, statusOf } from './examStatus';

export const EXAM_SELECT = {
  id: true,
  title: true,
  course: true,
  timeLimitSec: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { questions: true } },
  sessions: {
    select: {
      id: true,
      mode: true,
      state: true,
      joinCode: true,
      opensAt: true,
      closesAt: true,
      startedAt: true,
      endsAt: true,
      endedAt: true,
      createdAt: true,
      _count: { select: { participants: true, attempts: true } },
    },
  },
} as const satisfies Prisma.ExamSelect;

export const EXAM_DETAIL_SELECT = {
  ...EXAM_SELECT,
  instructions: true,
  defaultSettings: true,
  questions: { select: QUESTION_SELECT, orderBy: { position: 'asc' } },
} as const satisfies Prisma.ExamSelect;

export type ExamRow = Prisma.ExamGetPayload<{ select: typeof EXAM_SELECT }>;
export type ExamDetailRow = Prisma.ExamGetPayload<{ select: typeof EXAM_DETAIL_SELECT }>;

const iso = (date: Date | null) => date?.toISOString() ?? null;

/** Copies an explicit list of fields. `now` decides which sessions are live. */
export function toExamDTO(row: ExamRow, now: number): ExamDTO {
  const picked = pickSession(row.sessions, now);
  return {
    id: row.id,
    title: row.title,
    course: row.course,
    timeLimitSec: row.timeLimitSec,
    status: statusOf(picked?.state, row.status !== 'draft'),
    questionCount: row._count.questions,
    session: picked && {
      id: picked.session.id,
      mode: picked.session.mode,
      state: picked.state,
      joinCode: picked.session.joinCode,
      opensAt: iso(picked.session.opensAt),
      closesAt: iso(picked.session.closesAt),
      startedAt: iso(picked.session.startedAt),
      endedAt: iso(picked.session.endedAt),
      joinedCount: picked.session._count.participants,
      attemptCount: picked.session._count.attempts,
    },
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** For the exam's owner only: it holds the correct answers. */
export function toExamDetailDTO(row: ExamDetailRow, now: number): ExamDetailDTO {
  return {
    ...toExamDTO(row, now),
    instructions: row.instructions,
    delivery: deliveryOf(row.defaultSettings),
    questions: row.questions.map(toQuestionDTO),
  };
}
