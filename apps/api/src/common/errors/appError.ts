import { ERROR_MESSAGES, type ErrorCode } from '@gradify/shared';

const HTTP_STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  TOKEN_EXPIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,

  EMAIL_TAKEN: 409,
  INVALID_CREDENTIALS: 401,
  ACCOUNT_LOCKED: 423,
  EMAIL_NOT_VERIFIED: 403,
  CODE_INVALID: 400,
  CODE_EXPIRED: 400,
  TOO_MANY_ATTEMPTS: 429,
  REFRESH_TOKEN_REUSED: 401,
  RESET_TOKEN_INVALID: 400,

  EXAM_INVALID: 422,
  EXAM_IN_USE: 409,
  LIMIT_REACHED: 403,

  CODE_NOT_FOUND: 404,
  EXAM_NOT_OPEN: 409,
  EXAM_CLOSED: 409,
  LATE_JOIN_OFF: 409,
  SESSION_FULL: 409,
  NAME_TAKEN: 409,
  // Not 401: the web client would try to refresh the token.
  PARTICIPANT_REPLACED: 403,

  SESSION_PAUSED: 409,
  DEADLINE_PASSED: 409,
  ATTEMPT_SUBMITTED: 409,
  ATTEMPT_IN_PROGRESS: 409,
  QUESTION_NOT_IN_EXAM: 400,
  RESPONSE_INVALID: 400,

  INVALID_TRANSITION: 409,
  NO_STUDENTS: 409,
  NO_STUDENTS_CONNECTED: 409,

  IMPORT_FILE_INVALID: 400,
  IMPORT_FAILED: 422,
  // S3_* not set (only allowed outside production).
  STORAGE_UNAVAILABLE: 503,
  IMPORT_NOT_RETRYABLE: 409,
  /** `details: { issues: string[] }`, the builder's messages for the draft. */
  IMPORT_DRAFT_INVALID: 422,
  IMPORT_NOT_IN_REVIEW: 409,
  IMPORT_PAGE_UNAVAILABLE: 422,
  IMPORT_NOTHING_APPROVED: 409,
};

export interface AppErrorOptions {
  /** Replaces the default message. The client sees it. */
  message?: string;
  /** Extra data the client can act on. The client sees it. */
  details?: unknown;
  /** The underlying error, for debugging. The client never sees it. */
  cause?: unknown;
  /** When a refused request may be tried again. Sent as `Retry-After` in whole seconds. */
  retryAfterMs?: number;
}

/** An expected failure. AllExceptionsFilter turns it into `{ error: { code, message, details? } }`. */
export class AppError extends Error {
  readonly status: number;
  readonly details: unknown;
  readonly retryAfterSec: number | undefined;

  constructor(
    readonly code: ErrorCode,
    { message = ERROR_MESSAGES[code], details, cause, retryAfterMs }: AppErrorOptions = {},
  ) {
    super(message, { cause });
    this.name = 'AppError';
    this.status = HTTP_STATUS[code];
    this.details = details;
    this.retryAfterSec =
      retryAfterMs === undefined ? undefined : Math.max(1, Math.ceil(retryAfterMs / 1000));
  }
}
