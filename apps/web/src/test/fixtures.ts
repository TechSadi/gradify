import type { ExamDTO, UserDTO } from '@gradify/shared';

/** A signed-in teacher, as the API returns them. */
export const USER: UserDTO = {
  id: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b',
  email: 'a.teacher@example.com',
  emailVerified: true,
  name: 'Aminata Ndiaye',
  displayTitle: 'Lecturer',
  school: null,
  avatarUrl: null,
  plan: 'free',
  theme: 'system',
  notifyResultsReady: true,
  notifyImportFinished: true,
  notifyUsage80: true,
  hasPassword: true,
  passwordChangedAt: '2026-09-01T10:00:00.000Z',
  googleLinked: false,
  googleEmail: null,
};

/** A draft, as the API returns it in a list. */
export const EXAM: ExamDTO = {
  id: '0193b3c4-5d6e-7f80-8a9b-000000000001',
  title: 'Organic Chemistry, Practice set',
  course: 'CHEM 210',
  timeLimitSec: 1_200,
  status: 'draft',
  questionCount: 12,
  session: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-09T16:00:00.000Z',
};

const SESSION: NonNullable<ExamDTO['session']> = {
  id: '0193b3c4-5d6e-7f80-8a9b-0000000000a1',
  mode: 'live',
  state: 'ended',
  opensAt: null,
  closesAt: null,
  startedAt: null,
  endedAt: null,
  joinedCount: 0,
  attemptCount: 0,
};

/** An exam in a session, so with any status but draft. */
export const examWith = (
  exam: Partial<ExamDTO>,
  session: Partial<NonNullable<ExamDTO['session']>>,
): ExamDTO => ({ ...EXAM, ...exam, session: { ...SESSION, ...session } });

export const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const errorResponse = (status: number, code: string, message = 'msg', details?: unknown) =>
  jsonResponse(status, { error: { code, message, details } });
