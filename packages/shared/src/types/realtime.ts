/** Entities sent over sockets. Every time is epoch milliseconds, stamped by the server. */

export type SessionMode = 'live' | 'scheduled';
export type SessionState = 'lobby' | 'running' | 'paused' | 'scheduled' | 'open' | 'ended';
export type SessionEndReason = 'teacher' | 'time' | 'window_closed';

export type AttemptStatus = 'not_started' | 'in_progress' | 'submitted' | 'voided';
export type SubmitReason = 'student' | 'time_up' | 'teacher_ended' | 'window_closed' | 'violations';

export type MonitoringLevel = 'off' | 'standard' | 'strict';

/** Monitoring events a student's browser may report. */
export const CLIENT_INTEGRITY_EVENT_TYPES = [
  'tab_hidden',
  'window_blur',
  'fullscreen_exit',
  'fullscreen_unsupported',
  'copy_blocked',
  'paste_blocked',
  'context_menu_blocked',
] as const;
export type ClientIntegrityEventType = (typeof CLIENT_INTEGRITY_EVENT_TYPES)[number];
/** Includes the events only the server records. */
export type IntegrityEventType = ClientIntegrityEventType | 'multiple_devices' | 'reconnected';

export interface SessionSettings {
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  autoSubmitAtZero: true;
  oneMinuteSound: true;
  monitoring: MonitoringLevel;
  /** Violations before auto-submit (strict only); null = never. */
  strictAutoSubmitAfter: number | null;
  showScoreAfterSubmit: true;
  allowLateJoin: boolean;
  graceSec: number;
}

/** The teacher's view of a session. Never sent to students. */
export interface LiveSession {
  id: string;
  examTitle: string;
  mode: SessionMode;
  state: SessionState;
  joinCode: string;
  joinUrl: string;
  questionCount: number;
  timeLimitSec: number;
  startedAt: number | null;
  endsAt: number | null;
  pausedAt: number | null;
  opensAt: number | null;
  closesAt: number | null;
  maxStudents: number;
  settings: SessionSettings;
}

/**
 * The session as a student sees it (studentSessionInfoSchema in schemas/student.ts). Sent by
 * REST (lookup and join), so unlike the socket entities its times are ISO strings.
 */
export interface StudentSessionInfo {
  sessionId: string;
  joinCode: string;
  mode: SessionMode;
  state: SessionState;
  examTitle: string;
  teacherName: string;
  questionCount: number;
  timeLimitSec: number;
  opensAt: string | null;
  closesAt: string | null;
  /** The teacher's instructions, read before Start. Null when there are none. */
  instructions: string | null;
  /** The session's monitoring level, so the notice can show before Start. */
  monitoring: MonitoringLevel;
}

export interface SessionCounts {
  joined: number;
  waiting: number;
  answering: number;
  submitted: number;
  disconnected: number;
  flagged: number;
}

/** One student in the teacher's roster: progress only, never their answers. */
export interface RosterRow {
  participantId: string;
  name: string;
  joinedAt: number;
  status: 'waiting' | 'answering' | 'submitted' | 'disconnected';
  answered: number;
  total: number;
  /** Null until submitted. */
  score: number | null;
  /** Epoch ms of the submit; null until submitted. */
  submittedAt: number | null;
  flagCount: number;
  lastFlag: { type: IntegrityEventType; at: number } | null;
}

export type ImportStage = 'reading' | 'ocr' | 'finding_questions' | 'matching_key';

export interface ImportProgress {
  jobId: string;
  examId: string;
  stage: ImportStage;
  /** 0 to 100. */
  progress: number;
  page?: number;
  pageCount?: number;
}
