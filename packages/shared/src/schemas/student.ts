import { z } from 'zod';
import { JOIN_CODE_LENGTH, MAX_STUDENT_NAME_LENGTH, MIN_STUDENT_NAME_LENGTH } from '../constants';
import { answerResponseSchema } from '../events';
import { collapseSpaces } from '../grading/normalize';
import type { AttemptStatus, StudentSessionInfo, SubmitReason } from '../types/realtime';
import { MONITORING_LEVELS, SESSION_MODES, SESSION_STATES } from './exam';
import { QUESTION_TYPES } from './question';

/**
 * A question as a student gets it, in their own order. Strict: no correct answer, match rules,
 * explanation or source may ever be added (docs/SECURITY.md, Answer secrecy).
 */
export const studentQuestionSchema = z.strictObject({
  id: z.uuid(),
  number: z.int(),
  type: z.enum(QUESTION_TYPES),
  stem: z.string(),
  points: z.int(),
  /** Multiple choice only. */
  options: z.array(z.strictObject({ id: z.string(), text: z.string() })).optional(),
});
export type StudentQuestion = z.infer<typeof studentQuestionSchema>;

// Joining (docs/ARCHITECTURE.md, Student access)

export const STUDENT_NAME_LENGTH_MESSAGE = `Enter your full name (${MIN_STUDENT_NAME_LENGTH}–${MAX_STUDENT_NAME_LENGTH} letters).`;
export const STUDENT_NAME_CHARS_MESSAGE = 'Use letters, spaces, apostrophes, dots or hyphens only.';
export const JOIN_CODE_MESSAGE = 'Codes are 6 digits, like 482 913.';

// Longer input is refused before any work is done on it.
const MAX_RAW_NAME_LENGTH = MAX_STUDENT_NAME_LENGTH * 4;
const MAX_RAW_CODE_LENGTH = 32;
const CURLY_APOSTROPHES = /[‘’‛]/g;
const NAME_CHARS = /^[\p{L}\p{M} .'-]+$/u;
const LETTER = /\p{L}/u;
const MARKS = /\p{M}/gu;

/** Composed accents, one space between words, none around them, straight apostrophes. */
const tidyName = (name: string): string => collapseSpaces(name).replace(CURLY_APOSTROPHES, "'");

/**
 * A student's full name: 2–60 Unicode letters (counted after trimming and composing accents),
 * spaces, dots, apostrophes and hyphens. The output is the tidied name that is stored and shown.
 */
export const studentNameSchema = z
  .string()
  .max(MAX_RAW_NAME_LENGTH, STUDENT_NAME_LENGTH_MESSAGE)
  .transform(tidyName)
  .superRefine((name, ctx) => {
    const length = [...name].length;
    if (length > 0 && (!NAME_CHARS.test(name) || !LETTER.test(name))) {
      ctx.addIssue({ code: 'custom', message: STUDENT_NAME_CHARS_MESSAGE });
    } else if (length < MIN_STUDENT_NAME_LENGTH || length > MAX_STUDENT_NAME_LENGTH) {
      ctx.addIssue({ code: 'custom', message: STUDENT_NAME_LENGTH_MESSAGE });
    }
  });

/**
 * The form of a name used for the "one name per session" rule: case- and accent-insensitive,
 * so "José Núñez" and "jose nunez" are the same student.
 */
export function toNameKey(name: string): string {
  return tidyName(name).toLowerCase().normalize('NFD').replace(MARKS, '').normalize('NFC');
}

const JOIN_CODE = new RegExp(`^\\d{${JOIN_CODE_LENGTH}}$`);

/** Six digits. Spaces are dropped, so "482 913" works as shown on the teacher's screen. */
export const joinCodeSchema = z
  .string()
  .max(MAX_RAW_CODE_LENGTH, JOIN_CODE_MESSAGE)
  .transform((code) => code.replace(/\s+/g, ''))
  .pipe(z.string().regex(JOIN_CODE, JOIN_CODE_MESSAGE));

/** POST /api/student/lookup: the "Exam found" step, before the name. */
export const lookupSchema = z.strictObject({ code: joinCodeSchema });
export type LookupInput = z.input<typeof lookupSchema>;

/** POST /api/student/join. */
export const joinSchema = z.strictObject({ code: joinCodeSchema, name: studentNameSchema });
export type JoinInput = z.input<typeof joinSchema>;
export type JoinRequest = z.output<typeof joinSchema>;

/**
 * The session as a student sees it: the lookup's response and part of the join's. Strict, so the
 * teacher's settings and limits can't slip in. Times are ISO strings.
 */
export const studentSessionInfoSchema = z.strictObject({
  sessionId: z.uuid(),
  joinCode: z.string(),
  mode: z.enum(SESSION_MODES),
  state: z.enum(SESSION_STATES),
  examTitle: z.string(),
  teacherName: z.string(),
  questionCount: z.int(),
  timeLimitSec: z.int(),
  opensAt: z.iso.datetime().nullable(),
  closesAt: z.iso.datetime().nullable(),
  /** The teacher's instructions, read before Start. Null when there are none. */
  instructions: z.string().nullable(),
  /** The session's monitoring level, so the notice can show before Start. */
  monitoring: z.enum(MONITORING_LEVELS),
}) satisfies z.ZodType<StudentSessionInfo>;

export const joinResponseSchema = z.strictObject({
  participant: z.strictObject({ id: z.uuid(), name: z.string() }),
  session: studentSessionInfoSchema,
  /** Student access token (JWT, typ "student"). The participant token travels in its cookie. */
  accessToken: z.string().min(1),
});
export type JoinResponse = z.infer<typeof joinResponseSchema>;

/** POST /api/student/sessions/:id/token. */
export const studentTokenResponseSchema = z.strictObject({ accessToken: z.string().min(1) });
export type StudentTokenResponse = z.infer<typeof studentTokenResponseSchema>;

// Taking an exam (docs/ARCHITECTURE.md, What the student receives)

export const ATTEMPT_STATUSES = [
  'not_started',
  'in_progress',
  'submitted',
  'voided',
] as const satisfies AttemptStatus[];

const epochMsSchema = z.int().nonnegative();

/**
 * POST /api/student/attempt/start and GET /api/student/attempt: the student's attempt, its
 * questions in their order and the answers saved so far. Strict at every level, so no answer key,
 * score or setting can slip in. Times are epoch milliseconds, like `serverNow`.
 */
export const studentAttemptSchema = z.strictObject({
  attempt: z.strictObject({
    id: z.uuid(),
    status: z.enum(ATTEMPT_STATUSES),
    startedAt: epochMsSchema.nullable(),
    deadlineAt: epochMsSchema.nullable(),
    questionCount: z.int(),
  }),
  questions: z.array(studentQuestionSchema),
  /** By question id: the latest saved response and its `clientSeq`. */
  answers: z.record(
    z.uuid(),
    z.strictObject({ response: answerResponseSchema, clientSeq: z.int().positive() }),
  ),
  /** "Flag for review" lives on the client, so the server always sends []. */
  flags: z.array(z.string()),
  serverNow: epochMsSchema,
  monitoring: z.enum(MONITORING_LEVELS),
  instructions: z.string().nullable(),
  /**
   * The session's state and pause, so a reload or the lobby's resync knows a live exam is
   * paused. `pausedAt` is null while the clock runs.
   */
  session: z.strictObject({
    state: z.enum(SESSION_STATES),
    pausedAt: epochMsSchema.nullable(),
  }),
});
export type StudentAttempt = z.infer<typeof studentAttemptSchema>;

// Submitting (docs/ARCHITECTURE.md, Submit)

export const SUBMIT_REASONS = [
  'student',
  'time_up',
  'teacher_ended',
  'window_closed',
  'violations',
] as const satisfies SubmitReason[];

/**
 * POST /api/student/attempt/submit. Only the key: the server picks the reason from its own clock,
 * and flags don't affect grading. The key is made once per attempt, so retries send the same one.
 */
export const submitAttemptBodySchema = z.strictObject({ submitKey: z.uuid() });
export type SubmitAttemptBody = z.infer<typeof submitAttemptBodySchema>;

/**
 * The submit response, GET /api/student/attempt/result and the `attempt:submitted` payload.
 * The score only (decided): strict, so no answer, key or explanation can slip in.
 */
export const attemptResultSchema = z.strictObject({
  attemptId: z.uuid(),
  reason: z.enum(SUBMIT_REASONS),
  score: z.number().nonnegative(),
  maxScore: z.number().nonnegative(),
  /** Rounded to a whole number. */
  percent: z.int().min(0).max(100),
});
export type AttemptResult = z.infer<typeof attemptResultSchema>;
