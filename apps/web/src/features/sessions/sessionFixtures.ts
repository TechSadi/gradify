import type { SessionListDTO, SessionListItem } from '@gradify/shared';

// Sessions as GET /api/sessions returns them, for the tests. Local times, so the copy reads the
// same in every time zone. "Now" is Wednesday 9 December 2026, 14:30.

export const NOW = new Date(2026, 11, 9, 14, 30);
export const at = (month: number, day: number, hour = 0, minute = 0) =>
  new Date(2026, month - 1, day, hour, minute).toISOString();

export const sessionId = (n: number) =>
  `0193b3c4-5d6e-7f80-8a9b-0000000005${String(n).padStart(2, '0')}`;
export const examId = (n: number) =>
  `0193b3c4-5d6e-7f80-8a9b-0000000006${String(n).padStart(2, '0')}`;

const BASE: SessionListItem = {
  id: sessionId(1),
  examId: examId(1),
  examTitle: 'Data Structures, Quiz 3',
  course: 'CS 201',
  mode: 'live',
  state: 'running',
  joinCode: '482913',
  opensAt: null,
  closesAt: null,
  startedAt: at(12, 9, 14),
  endsAt: at(12, 9, 14, 45),
  pausedAt: null,
  endedAt: null,
  maxStudents: 150,
  joinedCount: 38,
  submittedCount: 21,
  createdAt: at(12, 9, 13, 50),
};

/** A live session, running since 14:00 and ending at 14:45. */
export const RUNNING = BASE;

/** A live session still in its lobby. */
export const LOBBY: SessionListItem = {
  ...BASE,
  id: sessionId(2),
  examId: examId(2),
  examTitle: 'Algorithms, Warm-up',
  state: 'lobby',
  joinCode: '120034',
  startedAt: null,
  endsAt: null,
  joinedCount: 4,
  submittedCount: 0,
  createdAt: at(12, 9, 14, 20),
};

/** A scheduled window open now, until 18:00 today. */
export const OPEN: SessionListItem = {
  ...BASE,
  id: sessionId(3),
  examId: examId(3),
  examTitle: 'Intro to Economics, Week 6',
  course: 'ECON 101',
  mode: 'scheduled',
  state: 'open',
  joinCode: '903377',
  opensAt: at(12, 9, 10),
  closesAt: at(12, 9, 18),
  startedAt: null,
  endsAt: null,
  joinedCount: 12,
  submittedCount: 5,
  createdAt: at(12, 8, 9),
};

/** A scheduled window on Friday, 09:00 to 11:00. */
export const UPCOMING: SessionListItem = {
  ...BASE,
  id: sessionId(4),
  examId: examId(4),
  examTitle: 'Calculus II, Midterm',
  course: 'MATH 152',
  mode: 'scheduled',
  state: 'scheduled',
  joinCode: '615204',
  opensAt: at(12, 11, 9),
  closesAt: at(12, 11, 11),
  startedAt: null,
  endsAt: null,
  joinedCount: 0,
  submittedCount: 0,
  createdAt: at(12, 7, 9),
};

/** A live session that ran on 2 December. */
export const PAST_LIVE: SessionListItem = {
  ...BASE,
  id: sessionId(5),
  examId: examId(5),
  examTitle: 'Data Structures, Quiz 2',
  state: 'ended',
  joinCode: null,
  startedAt: at(12, 2, 14),
  endsAt: at(12, 2, 14, 30),
  endedAt: at(12, 2, 14, 30),
  joinedCount: 41,
  submittedCount: 41,
  createdAt: at(12, 2, 13, 50),
};

/** A scheduled window that closed on 28 November. */
export const PAST_SCHEDULED: SessionListItem = {
  ...BASE,
  id: sessionId(6),
  examId: examId(6),
  examTitle: 'Calculus II, Quiz 4',
  course: 'MATH 152',
  mode: 'scheduled',
  state: 'ended',
  joinCode: null,
  opensAt: at(11, 28, 9),
  closesAt: at(11, 28, 18),
  startedAt: null,
  endsAt: null,
  endedAt: at(11, 28, 18),
  joinedCount: 60,
  submittedCount: 57,
  createdAt: at(11, 20, 9),
};

export const sessionWith = (changes: Partial<SessionListItem>): SessionListItem => ({
  ...BASE,
  ...changes,
});

export const listOf = (sessions: SessionListItem[], serverNow = NOW.getTime()): SessionListDTO => ({
  sessions,
  serverNow,
});
