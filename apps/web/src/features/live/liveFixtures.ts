import type { LiveSession, RosterRow, SessionCounts } from '@gradify/shared';

// Test data for the live classroom.

export const SESSION_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000a1';
const JOINED_AT = Date.UTC(2026, 11, 12, 13, 52);

export const LIVE_SESSION: LiveSession = {
  id: SESSION_ID,
  examTitle: 'Data Structures — Quiz 3',
  mode: 'live',
  state: 'lobby',
  joinCode: '482913',
  joinUrl: 'http://localhost:3000/j/482913',
  questionCount: 15,
  timeLimitSec: 900,
  startedAt: null,
  endsAt: null,
  pausedAt: null,
  opensAt: null,
  closesAt: null,
  maxStudents: 150,
  settings: {
    shuffleQuestions: false,
    shuffleOptions: false,
    autoSubmitAtZero: true,
    oneMinuteSound: true,
    monitoring: 'standard',
    strictAutoSubmitAfter: null,
    showScoreAfterSubmit: true,
    allowLateJoin: false,
    graceSec: 0,
  },
};

export function counts(changes: Partial<SessionCounts> = {}): SessionCounts {
  return {
    joined: 0,
    waiting: 0,
    answering: 0,
    submitted: 0,
    disconnected: 0,
    flagged: 0,
    ...changes,
  };
}

export function rosterRow(index: number, changes: Partial<RosterRow> = {}): RosterRow {
  return {
    participantId: `0193b3c4-5d6e-7f80-8a9b-${String(index).padStart(12, '0')}`,
    name: `Student ${index}`,
    joinedAt: JOINED_AT + index * 60_000,
    status: 'waiting',
    answered: 0,
    total: 15,
    score: null,
    submittedAt: null,
    flagCount: 0,
    lastFlag: null,
    noFullscreen: false,
    ...changes,
  };
}
