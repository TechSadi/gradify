import type { SessionResults, SessionStudents, SessionTrends } from '@gradify/shared';

// For the tests: the mockup's closed session (tpl-Results data).

export const SESSION_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a60';

type Question = SessionResults['questions'][number];

const question = (
  position: number,
  title: string,
  percentCorrect: number | null,
  extra: Pick<Question, 'type' | 'discrimination' | 'averageTimeSec' | 'commonWrongAnswer'>,
): Question => ({
  questionId: `0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4b${String(position).padStart(2, '0')}`,
  position,
  title,
  percentCorrect,
  ...extra,
});

export const CLOSED: SessionResults = {
  session: {
    id: SESSION_ID,
    examTitle: 'Data Structures — Quiz 2',
    mode: 'live',
    state: 'ended',
    versionNo: 3,
    endedAt: '2026-12-02T15:20:00.000Z',
  },
  summary: {
    submitted: 41,
    participants: 43,
    averagePercent: 71,
    medianPercent: 73,
    highestPercent: 100,
    averageDurationSec: 708,
  },
  distribution: [0, 0, 1, 1, 3, 5, 9, 10, 8, 4],
  questions: [
    question(1, 'LIFO data structure', 95, {
      type: 'mcq',
      discrimination: 0.09,
      averageTimeSec: 21,
      commonWrongAnswer: 'Queue',
    }),
    question(2, 'BST left child rule', 90, {
      type: 'true_false',
      discrimination: 0.18,
      averageTimeSec: 14,
      commonWrongAnswer: 'False',
    }),
    question(4, 'BST traversal in ascending order', 48, {
      type: 'mcq',
      discrimination: 0.55,
      averageTimeSec: 62,
      commonWrongAnswer: 'Pre-order',
    }),
    question(7, 'A heap is always a BST', 63, {
      type: 'true_false',
      discrimination: -0.09,
      averageTimeSec: 25,
      commonWrongAnswer: 'True',
    }),
    question(9, 'Height of a complete binary tree', 34, {
      type: 'fill_blank',
      discrimination: 0.64,
      averageTimeSec: 95,
      commonWrongAnswer: 'n/2',
    }),
    question(12, 'Hash table average lookup time', 57, {
      type: 'mcq',
      discrimination: 0.36,
      averageTimeSec: 48,
      commonWrongAnswer: 'O(log n)',
    }),
  ],
  computedAt: '2026-12-02T15:20:05.000Z',
};

/** A live session under way that nobody has submitted yet. */
export const RUNNING_EMPTY: SessionResults = {
  ...CLOSED,
  session: { ...CLOSED.session, state: 'running', endedAt: null },
  summary: {
    submitted: 0,
    participants: 12,
    averagePercent: null,
    medianPercent: null,
    highestPercent: null,
    averageDurationSec: null,
  },
  distribution: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  questions: CLOSED.questions.map((q) => ({
    ...q,
    percentCorrect: null,
    discrimination: null,
    averageTimeSec: null,
    commonWrongAnswer: null,
  })),
};

type Student = SessionStudents['students'][number];

const student = (n: number, name: string, row: Partial<Student>): Student => ({
  participantId: `0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4c${String(n).padStart(2, '0')}`,
  name,
  status: 'submitted',
  score: null,
  maxScore: 15,
  percent: null,
  durationSec: null,
  submitReason: 'student',
  rank: null,
  flagCount: 0,
  noFullscreen: false,
  ...row,
});

/** The mockup's students, in rank order as the API sends them, with a tie and two to come. */
export const STUDENTS: SessionStudents = {
  students: [
    student(1, 'Aminata K.', { score: 14, percent: 93, durationSec: 662, rank: 1 }),
    student(2, 'Moussa D.', { score: 13, percent: 87, durationSec: 760, rank: 2 }),
    student(3, 'Fatou S.', {
      score: 12,
      percent: 80,
      durationSec: 900,
      rank: 3,
      submitReason: 'time_up',
    }),
    student(4, 'Awa B.', {
      score: 11,
      percent: 73,
      durationSec: 808,
      rank: 4,
      flagCount: 1,
    }),
    student(5, 'Mariama F.', { score: 11, percent: 73, durationSec: 701, rank: 4 }),
    student(6, 'Ibrahima N.', {
      score: 9,
      percent: 60,
      durationSec: 555,
      rank: 6,
      flagCount: 3,
    }),
    student(7, 'Cheikh T.', {
      score: 7,
      percent: 47,
      durationSec: 900,
      rank: 7,
      submitReason: 'time_up',
    }),
    student(8, 'Ousmane L.', { status: 'in_progress', submitReason: null }),
    student(9, 'Khady M.', { status: 'not_started', submitReason: null }),
  ],
};

/** Three sessions of the exam, newest first; the one on the page is the newest. */
export const TRENDS: SessionTrends = {
  sessions: [
    {
      sessionId: SESSION_ID,
      date: '2026-12-02T15:20:00.000Z',
      versionNo: 3,
      submitted: 41,
      average: 71,
      median: 73,
      current: true,
    },
    {
      sessionId: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a61',
      date: '2026-11-18T10:00:00.000Z',
      versionNo: 2,
      submitted: 36,
      average: 64,
      median: 66,
      current: false,
    },
    {
      sessionId: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a62',
      date: '2026-11-04T10:00:00.000Z',
      versionNo: 2,
      submitted: 0,
      average: null,
      median: null,
      current: false,
    },
  ],
};

/** An exam run once: no trend to show. */
export const ONE_SESSION: SessionTrends = { sessions: TRENDS.sessions.slice(0, 1) };
