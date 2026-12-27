import { z } from 'zod';
import { JOIN_CODE_LENGTH } from '../constants';
import { TIMELINE_EVENT_TYPES } from '../types/realtime';
import { MONITORING_LEVELS, SESSION_MODES, SESSION_STATES } from './exam';
import { QUESTION_TYPES } from './question';
import { ATTEMPT_STATUSES, SUBMIT_REASONS } from './student';

/** Score bins of the distribution chart: 0–9, 10–19, … 80–89, 90–100 percent. */
export const RESULTS_DISTRIBUTION_BINS = 10;
/** A question's prompt in the results, as plain text, cut to this length. */
export const RESULTS_QUESTION_TITLE_LENGTH = 200;
/** The discrimination index is shown from this many submitted attempts. */
export const RESULTS_DISCRIMINATION_MIN_SUBMITTED = 10;
/** Share of the class in each of the upper and lower groups of the discrimination index. */
export const RESULTS_DISCRIMINATION_GROUP_SHARE = 0.27;
/** A typed wrong answer is shown only when at least this many students gave it. */
export const RESULTS_COMMON_WRONG_TEXT_MIN = 2;
/** Trends compare at most this many sessions of the same exam, the most recent. */
export const RESULTS_TRENDS_LIMIT = 20;

const count = z.int().min(0);
const percent = z.int().min(0).max(100).nullable();

/**
 * GET /api/sessions/:id/results, for the session's owner (docs/ARCHITECTURE.md, Results).
 * Aggregates only: no student's answers, and none of the correct answers, accepted alternatives,
 * match rules or explanations. Strict, so nothing else can slip in.
 * Percentages are whole numbers; all are null until someone submits.
 */
export const sessionResultsSchema = z.strictObject({
  session: z.strictObject({
    id: z.uuid(),
    examTitle: z.string(),
    mode: z.enum(SESSION_MODES),
    state: z.enum(SESSION_STATES),
    versionNo: z.int().positive(),
    endedAt: z.iso.datetime().nullable(),
  }),
  summary: z.strictObject({
    submitted: count,
    /** Students who joined the session. */
    participants: count,
    averagePercent: percent,
    medianPercent: percent,
    highestPercent: percent,
    averageDurationSec: count.nullable(),
  }),
  /** Submitted attempts per score bin (RESULTS_DISTRIBUTION_BINS). */
  distribution: z.array(count).length(RESULTS_DISTRIBUTION_BINS),
  /** In the order of the exam version; `position` is 1-based ("Q9"). */
  questions: z.array(
    z.strictObject({
      questionId: z.uuid(),
      position: z.int().positive(),
      title: z.string().max(RESULTS_QUESTION_TITLE_LENGTH),
      type: z.enum(QUESTION_TYPES),
      /** Share of submitted attempts that got it right; unanswered counts as wrong. */
      percentCorrect: percent,
      /**
       * Upper-27 % minus lower-27 % share correct, two decimals. Null under
       * RESULTS_DISCRIMINATION_MIN_SUBMITTED submitted attempts.
       */
      discrimination: z.number().min(-1).max(1).nullable(),
      /** Mean time on the question over the answers saved for it. */
      averageTimeSec: count.nullable(),
      /**
       * The wrong answer given most often, as an aggregate: the option text (MCQ), "True" or
       * "False", or a normalized typed answer that RESULTS_COMMON_WRONG_TEXT_MIN students gave.
       */
      commonWrongAnswer: z.string().nullable(),
    }),
  ),
  computedAt: z.iso.datetime(),
});
export type SessionResults = z.infer<typeof sessionResultsSchema>;

/**
 * GET /api/sessions/:id/students, for the session's owner: one row per participant with the
 * attempt's totals. Never a per-question answer (docs/SPEC.md, Product decisions). Strict.
 * Score fields, `submitReason` and `rank` are null until the attempt is submitted.
 */
export const studentRowSchema = z.strictObject({
  participantId: z.uuid(),
  name: z.string(),
  status: z.enum(ATTEMPT_STATUSES),
  /** Points, at most two decimals. */
  score: z.number().min(0).nullable(),
  maxScore: z.number().min(0).nullable(),
  percent,
  durationSec: count.nullable(),
  submitReason: z.enum(SUBMIT_REASONS).nullable(),
  /** Competition ranking by score: ties share a rank (1, 2, 2, 4). */
  rank: z.int().positive().nullable(),
  /** Violations plus other devices (PARTICIPANT_FLAG_TYPES). */
  flagCount: count,
  /** The browser has no full screen (Strict). Not a flag. */
  noFullscreen: z.boolean(),
});
export type StudentRow = z.infer<typeof studentRowSchema>;

export const sessionStudentsSchema = z.strictObject({ students: z.array(studentRowSchema) });
export type SessionStudents = z.infer<typeof sessionStudentsSchema>;

/**
 * One monitoring event of a student. `durationMs` when it was measured. Strict: what the server
 * keeps with it (client time, the devices' hash) never reaches the teacher.
 */
export const timelineEventSchema = z.strictObject({
  type: z.enum(TIMELINE_EVENT_TYPES),
  at: z.iso.datetime(),
  durationMs: count.nullable(),
});
export type TimelineEvent = z.infer<typeof timelineEventSchema>;

/**
 * GET /api/sessions/:id/participants/:pid, for the session's owner: the "Student details" pop-up
 * of the submissions page. The attempt's totals, times and monitoring timeline, never a per-question answer.
 * Strict. Score fields, `submitReason` and `rank` are null until the attempt is submitted;
 * `maxScore` is the version's total. `rank` is the one of the Students tab, out of
 * `rankedCount` ranked (submitted) students.
 */
export const participantDetailsSchema = z.strictObject({
  participantId: z.uuid(),
  name: z.string(),
  joinCode: z.string().regex(new RegExp(`^\\d{${JOIN_CODE_LENGTH}}$`)),
  status: z.enum(ATTEMPT_STATUSES),
  /** Points, at most two decimals. */
  score: z.number().min(0).nullable(),
  maxScore: z.number().min(0),
  percent,
  startedAt: z.iso.datetime().nullable(),
  submittedAt: z.iso.datetime().nullable(),
  durationSec: count.nullable(),
  submitReason: z.enum(SUBMIT_REASONS).nullable(),
  rank: z.int().positive().nullable(),
  rankedCount: count,
  /** The session's level: with `off` nothing was recorded. */
  monitoring: z.enum(MONITORING_LEVELS),
  /** Can be more than the flags in `events`: past the row limit they are only counted. */
  flagCount: count,
  /** Every monitoring event, flags or not, oldest first. */
  events: z.array(timelineEventSchema),
});
export type ParticipantDetails = z.infer<typeof participantDetailsSchema>;

/**
 * GET /api/sessions/:id/trends, for the session's owner: the average and median of the most
 * recent sessions of the same exam (RESULTS_TRENDS_LIMIT), newest first. `date` is when the
 * session started, or was created when it never started.
 */
export const sessionTrendsSchema = z.strictObject({
  sessions: z
    .array(
      z.strictObject({
        sessionId: z.uuid(),
        date: z.iso.datetime(),
        versionNo: z.int().positive(),
        submitted: count,
        average: percent,
        median: percent,
        /** The session the results page is showing. */
        current: z.boolean(),
      }),
    )
    .max(RESULTS_TRENDS_LIMIT),
});
export type SessionTrends = z.infer<typeof sessionTrendsSchema>;

/** An IANA time zone name this runtime knows ("Africa/Banjul"), or "UTC". */
function isIanaZone(timeZone: string): boolean {
  if (timeZone === 'UTC') return true;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * GET /api/sessions/:id/export.xlsx and export.pdf query. `tz` is the teacher's time zone, for
 * the start and submit times in the sheet (Excel dates carry no zone) and the start and generation
 * times in the PDF report, and for the date in the filename; UTC when absent.
 */
export const exportQuerySchema = z.strictObject({
  tz: z.string().min(1).max(64).refine(isIanaZone, 'Unknown time zone.').optional(),
});
export type ExportQuery = z.infer<typeof exportQuerySchema>;
