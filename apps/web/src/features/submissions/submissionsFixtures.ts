import type { ParticipantDetails, SessionResults, SessionStudents } from '@gradify/shared';
import { CLOSED, SESSION_ID } from '@/features/results/resultsFixtures';

// For the tests: the mockup's Quiz 3 session (tpl-Submission data). Times are built in the local
// time zone, so formatTime shows the mockup's "14:01" wherever the tests run.

export { SESSION_ID };

/** 2 Dec 2026 at hh:mm:ss, local time, as an ISO string. */
export const localIso = (hours: number, minutes: number, seconds = 0) =>
  new Date(2026, 11, 2, hours, minutes, seconds).toISOString();

export const participantId = (n: number) =>
  `0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4d${String(n).padStart(2, '0')}`;

/** The session has ended: no row menu. */
export const ENDED: SessionResults = {
  ...CLOSED,
  session: { ...CLOSED.session, examTitle: 'Data Structures, Quiz 3' },
};

/** The same session while it runs. */
export const RUNNING: SessionResults = {
  ...ENDED,
  session: { ...ENDED.session, state: 'running', endedAt: null },
};

type Student = SessionStudents['students'][number];

const student = (n: number, name: string, row: Partial<Student>): Student => ({
  participantId: participantId(n),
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

/** The mockup's ten students, by rank as the API sends them, then two who haven't submitted. */
export const STUDENTS: SessionStudents = {
  students: [
    student(3, 'Fatou Sow', { score: 15, percent: 100, durationSec: 782, rank: 1 }),
    student(2, 'Moussa Diop', { score: 14, percent: 93, durationSec: 770, rank: 2 }),
    student(9, 'Khady Lo', { score: 14, percent: 93, durationSec: 813, rank: 2 }),
    student(1, 'Aminata Diallo', {
      score: 13,
      percent: 87,
      durationSec: 688,
      rank: 4,
      flagCount: 2,
    }),
    student(7, 'Mariama Faye', {
      score: 13,
      percent: 87,
      durationSec: 725,
      rank: 4,
      flagCount: 1,
    }),
    student(6, 'Cheikh Thiam', { score: 12, percent: 80, durationSec: 701, rank: 6 }),
    student(5, 'Awa Ba', {
      score: 11,
      percent: 73,
      durationSec: 900,
      rank: 7,
      submitReason: 'time_up',
    }),
    student(8, 'Ousmane Gueye', { score: 10, percent: 67, durationSec: 619, rank: 8 }),
    student(4, 'Ibrahima Ndiaye', {
      score: 9,
      percent: 60,
      durationSec: 850,
      rank: 9,
      flagCount: 3,
    }),
    student(10, 'Pape Mbaye', {
      score: 8,
      percent: 53,
      durationSec: 660,
      rank: 10,
      submitReason: 'time_up',
    }),
    student(11, 'Seynabou Kane', { status: 'in_progress', submitReason: null }),
    student(12, 'Modou Fall', { status: 'not_started', submitReason: null }),
  ],
};

/** Aminata, as in the mockup's pop-up. */
export const AMINATA: ParticipantDetails = {
  participantId: participantId(1),
  name: 'Aminata Diallo',
  joinCode: '482913',
  status: 'submitted',
  score: 13,
  maxScore: 15,
  percent: 87,
  startedAt: localIso(14, 1),
  submittedAt: localIso(14, 12, 28),
  durationSec: 688,
  submitReason: 'student',
  rank: 4,
  rankedCount: 38,
  monitoring: 'strict',
  flagCount: 2,
  events: [
    { type: 'tab_hidden', at: localIso(14, 5), durationMs: 9_000 },
    { type: 'fullscreen_exit', at: localIso(14, 9), durationMs: 4_000 },
  ],
};

/** Awa: the time ran out, and no flags. */
export const AWA: ParticipantDetails = {
  ...AMINATA,
  participantId: participantId(5),
  name: 'Awa Ba',
  score: 11,
  percent: 73,
  startedAt: localIso(14, 0),
  submittedAt: localIso(14, 15),
  durationSec: 900,
  submitReason: 'time_up',
  rank: 18,
  flagCount: 0,
  events: [],
};

/** Joined, but hasn't started. */
export const MODOU: ParticipantDetails = {
  ...AMINATA,
  participantId: participantId(12),
  name: 'Modou Fall',
  status: 'not_started',
  score: null,
  percent: null,
  startedAt: null,
  submittedAt: null,
  durationSec: null,
  submitReason: null,
  rank: null,
  flagCount: 0,
  events: [],
};
