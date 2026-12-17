import {
  DEFAULT_DELIVERY,
  DEFAULT_MATCH_RULES,
  type ExamDetailDTO,
  type ExamDTO,
  type QuestionDTO,
  type UserDTO,
} from '@gradify/shared';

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

export const questionId = (number: number) => `0193b3c4-5d6e-7f80-8a9b-0000000000b${number}`;
/** One question of each type, as the API returns them to the teacher. */
export const MCQ: QuestionDTO = {
  id: questionId(1),
  type: 'mcq',
  stem: 'Which structure is LIFO?',
  points: 1,
  options: [
    { id: 'o1', text: 'Queue' },
    { id: 'o2', text: 'Stack' },
    { id: 'o3', text: 'Heap' },
  ],
  correct: { optionId: 'o2' },
  matchRules: DEFAULT_MATCH_RULES,
  explanation: null,
  source: 'manual',
};
export const TRUE_FALSE: QuestionDTO = {
  ...MCQ,
  id: questionId(2),
  type: 'true_false',
  stem: 'A tree is a graph.',
  options: [true, false],
  correct: { value: true },
};
export const BLANK: QuestionDTO = {
  ...MCQ,
  id: questionId(3),
  type: 'fill_blank',
  stem: 'Binary search is O(_____).',
  points: 2,
  options: [],
  correct: { accepted: ['log n', 'logn'] },
  matchRules: { caseSensitive: false, ignoreAccents: true, ignorePunctuation: false },
};
/** A draft that is ready to publish. */
export const EXAM_DETAIL: ExamDetailDTO = {
  ...EXAM,
  title: 'Data Structures quiz',
  timeLimitSec: 900,
  instructions: null,
  delivery: DEFAULT_DELIVERY,
  questions: [MCQ, TRUE_FALSE, BLANK],
};

const SESSION: NonNullable<ExamDTO['session']> = {
  id: '0193b3c4-5d6e-7f80-8a9b-0000000000a1',
  mode: 'live',
  state: 'ended',
  joinCode: '482913',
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
