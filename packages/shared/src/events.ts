import { z } from 'zod';
import {
  MAX_BLANK_ANSWER_LENGTH,
  MAX_INTEGRITY_DURATION_MS,
  MAX_OPTION_ID_LENGTH,
  MAX_TIME_SPENT_MS,
} from './constants';
import type { ErrorPayload } from './errors';
import type { ImportJobErrorCode } from './schemas/import';
// Type only: schemas/student.ts imports this file at runtime.
import type { AttemptResult } from './schemas/student';
import { CLIENT_INTEGRITY_EVENT_TYPES } from './types/realtime';
import type {
  AttemptStatus,
  ImportProgress,
  LiveSession,
  RosterRow,
  SessionCounts,
  SessionEndReason,
  SessionState,
} from './types/realtime';

/** Socket.IO contract. Permissions and behaviour per event are in docs/SOCKET-EVENTS.md. */

export const CLIENT_EVENTS = {
  LIVE_WATCH: 'live:watch',
  LIVE_UNWATCH: 'live:unwatch',
  SESSION_START: 'session:start',
  SESSION_PAUSE: 'session:pause',
  SESSION_RESUME: 'session:resume',
  SESSION_END: 'session:end',
  PARTICIPANT_ALLOW_REJOIN: 'participant:allow-rejoin',
  ATTEMPT_WATCH: 'attempt:watch',
  ANSWER_SAVE: 'answer:save',
  CLOCK_PING: 'clock:ping',
  INTEGRITY_EVENT: 'integrity:event',
} as const;
export type ClientEventName = (typeof CLIENT_EVENTS)[keyof typeof CLIENT_EVENTS];

export const SERVER_EVENTS = {
  ROSTER_UPDATE: 'roster:update',
  ROSTER_REMOVED: 'roster:removed',
  SESSION_STARTED: 'session:started',
  SESSION_PAUSED: 'session:paused',
  SESSION_RESUMED: 'session:resumed',
  SESSION_ENDED: 'session:ended',
  LOBBY_COUNT: 'lobby:count',
  SERVER_RESTARTING: 'server:restarting',
  ATTEMPT_SUBMITTED: 'attempt:submitted',
  PARTICIPANT_REPLACED: 'participant:replaced',
  IMPORT_PROGRESS: 'import:progress',
  IMPORT_DONE: 'import:done',
  /** To `teacher:<userId>`: one of their sessions was created, started, paused, resumed or ended. */
  SESSIONS_CHANGED: 'sessions:changed',
} as const;
export type ServerEventName = (typeof SERVER_EVENTS)[keyof typeof SERVER_EVENTS];

// ---------------------------------------------------------------------------
// Client → server
// ---------------------------------------------------------------------------

const epochMsSchema = z.int().nonnegative();
const sessionPayloadSchema = z.strictObject({ sessionId: z.uuid() });

/** A student's answer: multiple choice, true/false or fill in the blank. */
export const answerResponseSchema = z.union([
  z.strictObject({ optionId: z.string().min(1).max(MAX_OPTION_ID_LENGTH) }),
  z.strictObject({ value: z.boolean() }),
  z.strictObject({ text: z.string().trim().max(MAX_BLANK_ANSWER_LENGTH) }),
]);
export type AnswerResponse = z.infer<typeof answerResponseSchema>;

export const clientEventSchemas = {
  'live:watch': sessionPayloadSchema,
  'live:unwatch': sessionPayloadSchema,
  'session:start': sessionPayloadSchema,
  'session:pause': sessionPayloadSchema,
  'session:resume': sessionPayloadSchema,
  'session:end': sessionPayloadSchema,
  'participant:allow-rejoin': z.strictObject({ sessionId: z.uuid(), participantId: z.uuid() }),
  'attempt:watch': z.strictObject({ attemptId: z.uuid() }),
  'answer:save': z.strictObject({
    attemptId: z.uuid(),
    questionId: z.uuid(),
    response: answerResponseSchema,
    clientSeq: z.int().positive(),
    timeSpentMs: z.int().min(0).max(MAX_TIME_SPENT_MS),
  }),
  'clock:ping': z.strictObject({ clientSentAt: epochMsSchema }),
  'integrity:event': z.strictObject({
    attemptId: z.uuid(),
    type: z.enum(CLIENT_INTEGRITY_EVENT_TYPES),
    at: epochMsSchema,
    durationMs: z.int().min(0).max(MAX_INTEGRITY_DURATION_MS).optional(),
  }),
} satisfies Record<ClientEventName, z.ZodType>;

export type ClientEventPayload<E extends ClientEventName> = z.infer<(typeof clientEventSchemas)[E]>;

/** The `data` of a successful ack, per event. */
export interface ClientEventAckData {
  'live:watch': {
    session: LiveSession;
    counts: SessionCounts;
    roster: RosterRow[];
    serverNow: number;
  };
  'live:unwatch': Record<string, never>;
  'session:start': { endsAt: number; serverNow: number };
  'session:pause': Record<string, never>;
  'session:resume': { endsAt: number; serverNow: number };
  'session:end': { submitted: number };
  'participant:allow-rejoin': { until: number };
  'attempt:watch': {
    status: AttemptStatus;
    deadlineAt: number | null;
    serverNow: number;
    sessionState: SessionState;
    /** The session's `pausedAt`: set while the teacher has paused a live exam. */
    pausedAt: number | null;
  };
  /** `stale: true` means a newer save already exists, so the client drops this one. */
  'answer:save': { savedAt: number; clientSeq: number; stale: boolean };
  'clock:ping': { serverNow: number };
  /** `ignored` when nothing is monitored: Off, a paused session, a passed deadline. */
  'integrity:event': { violationCount: number; autoSubmitted: boolean } | { ignored: true };
}

export type Ack<T> = { ok: true; data: T } | { ok: false; error: ErrorPayload };

export type ClientToServerEvents = {
  [E in ClientEventName]: (
    payload: ClientEventPayload<E>,
    ack: (response: Ack<ClientEventAckData[E]>) => void,
  ) => void;
};

// ---------------------------------------------------------------------------
// Server → client
// ---------------------------------------------------------------------------

export interface ServerEventPayloads {
  /** `rows` holds only the rows that changed since the last update. */
  'roster:update': { sessionId: string; counts: SessionCounts; rows: RosterRow[] };
  'roster:removed': { sessionId: string; participantId: string };
  'session:started': { sessionId: string; endsAt: number; serverNow: number };
  'session:paused': { sessionId: string; pausedAt: number; serverNow: number };
  'session:resumed': { sessionId: string; endsAt: number; serverNow: number };
  'session:ended': { sessionId: string; reason: SessionEndReason; serverNow: number };
  'lobby:count': { sessionId: string; waiting: number };
  'server:restarting': Record<string, never>;
  /** `attemptResultSchema`: the score only. */
  'attempt:submitted': AttemptResult;
  'participant:replaced': Record<string, never>;
  'import:progress': ImportProgress;
  'import:done': {
    jobId: string;
    examId: string;
    status: 'review' | 'failed';
    /** Drafts kept: set when `status` is `review`, and when a failed run kept the drafts found. */
    draftCount?: number;
    /** Kept drafts with at least one flag; set with `draftCount`. */
    needsAttention?: number;
    /** Set when `status` is `failed`; the client shows its ERROR_MESSAGES text. */
    error?: ImportJobErrorCode;
  };
  /** Only the id: the teacher's pages refetch what they show (GET /api/sessions, the dashboard). */
  'sessions:changed': { sessionId: string };
}

export type ServerToClientEvents = {
  [E in ServerEventName]: (payload: ServerEventPayloads[E]) => void;
};
