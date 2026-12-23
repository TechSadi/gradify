import type { SessionResults } from '@gradify/shared';

// For the tests: the mockup's closed session (tpl-Results data).

export const SESSION_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a60';

const question = (position: number, title: string, percentCorrect: number | null) => ({
  questionId: `0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4b${String(position).padStart(2, '0')}`,
  position,
  title,
  percentCorrect,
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
    question(1, 'LIFO data structure', 95),
    question(2, 'BST left child rule', 90),
    question(4, 'BST traversal in ascending order', 48),
    question(7, 'A heap is always a BST', 63),
    question(9, 'Height of a complete binary tree', 34),
    question(12, 'Hash table average lookup time', 57),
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
  questions: CLOSED.questions.map((q) => ({ ...q, percentCorrect: null })),
};
