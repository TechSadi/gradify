/**
 * Every error code the API or a socket ack can return, with a default message that is safe to show.
 * Handlers may send a more specific message, such as the field that failed validation.
 */
export const ERROR_MESSAGES = {
  // General
  VALIDATION_ERROR: 'Check the details and try again.',
  UNAUTHENTICATED: 'Please sign in again.',
  TOKEN_EXPIRED: 'Your session has expired. Please sign in again.',
  FORBIDDEN: 'You can’t do that.',
  NOT_FOUND: 'We couldn’t find that.',
  RATE_LIMITED: 'Too many requests. Wait a moment and try again.',
  INTERNAL_ERROR: 'Something went wrong.',

  // Teacher accounts
  EMAIL_TAKEN: 'An account with this email already exists. Sign in instead.',
  INVALID_CREDENTIALS: 'The email or password is incorrect.',
  ACCOUNT_LOCKED: 'Too many failed sign-ins. Try again in 15 minutes.',
  EMAIL_NOT_VERIFIED: 'Verify your email to continue.',
  CODE_INVALID: 'That code isn’t right. Check your email and try again.',
  CODE_EXPIRED: 'That code has expired. Request a new one.',
  TOO_MANY_ATTEMPTS: 'Too many wrong codes. Request a new one.',
  REFRESH_TOKEN_REUSED: 'For your security, please sign in again.',
  RESET_TOKEN_INVALID: 'This reset link has expired or was already used. Request a new one.',

  // Exams and limits
  EXAM_INVALID: 'Fix the issues in the checklist before publishing.',
  EXAM_IN_USE: 'End the running session before deleting this exam.',
  LIMIT_REACHED: 'You’ve reached a limit of your plan.',

  // Joining
  CODE_NOT_FOUND: 'We couldn’t find that exam. Check the code with your teacher and try again.',
  EXAM_NOT_OPEN: 'This exam hasn’t opened yet.',
  EXAM_CLOSED: 'This exam is closed.',
  LATE_JOIN_OFF: 'This exam has already started, and joining late is turned off.',
  SESSION_FULL: 'This session is full. Ask your teacher to open another session.',
  NAME_TAKEN: 'Someone with this name has already joined. Add your surname or an initial.',
  PARTICIPANT_REPLACED: 'You continued on another device. This tab is closed.',

  // Taking an exam
  SESSION_PAUSED: 'Paused by your teacher.',
  DEADLINE_PASSED: 'Time is up, so this answer wasn’t saved.',
  ATTEMPT_SUBMITTED: 'This exam has already been submitted.',
  ATTEMPT_IN_PROGRESS: 'Submit the exam to see your score.',
  QUESTION_NOT_IN_EXAM: 'That question isn’t part of this exam.',
  RESPONSE_INVALID: 'That answer doesn’t fit this question.',

  // Live sessions
  INVALID_TRANSITION: 'The session has already changed. Refresh to see its current state.',
  NO_STUDENTS: 'No students have joined yet.',
  NO_STUDENTS_CONNECTED:
    'No students are connected right now. Ask them to reopen the exam page, then try again.',

  // Import
  IMPORT_FILE_INVALID: 'Upload a PDF or Word (.docx) file up to 20 MB.',
  IMPORT_FAILED: 'We couldn’t read this file. Try exporting it again as PDF.',
  STORAGE_UNAVAILABLE: 'File uploads aren’t available right now. Try again later.',
  IMPORT_NOT_RETRYABLE: 'This import can’t be retried. Upload the file again.',
  IMPORT_DRAFT_INVALID: 'Fix this question before approving it.',
  IMPORT_NOT_IN_REVIEW: 'This import can’t be changed now. Refresh to see where it is.',
  IMPORT_PAGE_UNAVAILABLE: 'We couldn’t show this page.',
  IMPORT_NOTHING_APPROVED: 'Approve at least one question first.',
} as const satisfies Record<string, string>;

export type ErrorCode = keyof typeof ERROR_MESSAGES;

export const ERROR_CODES = Object.keys(ERROR_MESSAGES) as ErrorCode[];

/** The `error` object in failed REST responses, failed acks and rejected socket handshakes. */
export interface ErrorPayload {
  code: ErrorCode;
  message: string;
  details?: unknown;
}

/** `details` of a VALIDATION_ERROR is a list of these. `path` is dotted, such as `options.0.text`. */
export interface ValidationErrorDetail {
  path: string;
  message: string;
}

export interface ApiErrorBody {
  error: ErrorPayload;
}
