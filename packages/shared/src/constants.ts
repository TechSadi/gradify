/** Product-wide limits and timings. Plan-dependent limits are in plans.ts. */

// Sessions and joining
export const JOIN_CODE_LENGTH = 6;
export const MAX_STUDENTS_PER_SESSION = 150;
export const MIN_STUDENT_NAME_LENGTH = 2;
export const MAX_STUDENT_NAME_LENGTH = 60;
/** How long "Let them continue on another device" stays open. */
export const REJOIN_WINDOW_MIN = 10;
/** The `typ` claim of a student access token. */
export const STUDENT_TOKEN_TYPE = 'student';
/** HttpOnly participant token cookie, `gr_pt_<sessionId>`, sent only to /api/student. */
export const PARTICIPANT_COOKIE_PREFIX = 'gr_pt_';
/** A scheduled session's participant cookie lasts until it closes plus this. */
export const PARTICIPANT_COOKIE_GRACE_HOURS = 24;
/** A live session has no closing time, so its participant cookie lasts this long from joining. */
export const LIVE_PARTICIPANT_COOKIE_HOURS = 48;
/** GET /api/sessions lists this many ended sessions, the latest first. No paging in v1. */
export const SESSION_LIST_PAST_LIMIT = 50;

// Teacher accounts
export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;
export const MIN_TEACHER_NAME_LENGTH = 2;
export const MAX_TEACHER_NAME_LENGTH = 100;
export const MAX_DISPLAY_TITLE_LENGTH = 100;
export const MAX_SCHOOL_LENGTH = 150;
export const MAX_EMAIL_LENGTH = 254;
export const EMAIL_CODE_LENGTH = 6;
/** How long an email verification code stays valid. */
export const EMAIL_CODE_TTL_MIN = 15;
/** Wrong codes allowed before a new code is needed. */
export const EMAIL_CODE_MAX_ATTEMPTS = 5;
export const EMAIL_CODE_RESEND_COOLDOWN_SEC = 60;
/** 32 random bytes in base64url. */
export const RESET_TOKEN_LENGTH = 43;
/** How long a password reset link works. */
export const PASSWORD_RESET_TTL_MIN = 30;
/** The "resend" countdown on Check your inbox. The API's per-email limit is what enforces. */
export const PASSWORD_RESET_RESEND_COOLDOWN_SEC = 60;

// Teacher sessions
/** The `typ` claim of a teacher access token. */
export const TEACHER_TOKEN_TYPE = 'teacher';
/** HttpOnly rotating refresh token, sent only to /api/auth. */
export const REFRESH_COOKIE = 'gr_refresh';
/** Signed-in hint for Next.js middleware. Grants nothing. */
export const SIGNED_IN_COOKIE = 'gr_si';
/** Server-side cap of a refresh token family without "Keep me signed in". */
export const SESSION_REFRESH_TTL_HOURS = 12;
/** 5 failed sign-ins per account within 15 min lock the account for 15 min. */
export const SIGN_IN_LOCKOUT = { maxFailures: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 };
/** HttpOnly cookie holding the Google sign-in's state, PKCE verifier, nonce and next page. */
export const GOOGLE_OAUTH_COOKIE = 'gr_oauth';
/** How long a Google sign-in may take between leaving and coming back. */
export const GOOGLE_OAUTH_TTL_MIN = 10;
/** `/signin?error=google`: a Google sign-in that did not work. */
export const GOOGLE_SIGN_IN_ERROR = 'google';
/** `/settings?tab=profile&google=…`: how linking a Google account from Settings ended. */
export const GOOGLE_LINK_PARAM = 'google';
/** linked: done. taken: that Google account belongs to another account. error: anything else. */
export const GOOGLE_LINK_RESULTS = ['linked', 'taken', 'error'] as const;
export type GoogleLinkResult = (typeof GOOGLE_LINK_RESULTS)[number];

/** Request header with the secret that proves a request came through the web app's proxy. */
export const PROXY_SECRET_HEADER = 'x-proxy-secret';

// Exams and questions
export const MAX_EXAM_TITLE_LENGTH = 150;
export const MAX_COURSE_LENGTH = 100;
export const MAX_INSTRUCTIONS_LENGTH = 2_000;
export const MAX_STEM_LENGTH = 2_000;
export const MAX_OPTION_LENGTH = 500;
export const MAX_EXPLANATION_LENGTH = 2_000;
export const MIN_MCQ_OPTIONS = 2;
export const MAX_MCQ_OPTIONS = 6;
export const MAX_OPTION_ID_LENGTH = 20;
export const MAX_ACCEPTED_ANSWERS = 10;
export const MAX_ACCEPTED_ANSWER_LENGTH = 100;
export const MIN_QUESTION_POINTS = 1;
export const MAX_QUESTION_POINTS = 100;
export const MIN_TIME_LIMIT_SEC = 60;
export const MAX_TIME_LIMIT_SEC = 28_800;

// Taking an exam
export const MAX_BLANK_ANSWER_LENGTH = 500;
export const AUTOSAVE_DEBOUNCE_MS = 400;
export const MAX_TIME_SPENT_MS = 3_600_000;
/** Default time after the deadline during which saves already on their way still count. */
export const GRACE_SEC = 5;
export const MAX_GRACE_SEC = 30;
/** How often the deadline sweeper runs, only while an attempt is open (ARCHITECTURE, The clock). */
export const SWEEP_INTERVAL_MS = 15_000;
/** The longest delay setTimeout takes (about 24.8 days); longer timeouts are capped and re-armed. */
export const MAX_TIMEOUT_MS = 2 ** 31 - 1;
/** Highest number of violations a teacher can allow before strict monitoring submits. */
export const MAX_STRICT_VIOLATIONS = 50;
/** Time left at the one-minute sound and warning colour (DESIGN-NOTES §8). */
export const ONE_MINUTE_WARNING_MS = 60_000;
/** Seconds left at which the timer's aria-live region speaks (DESIGN-NOTES §11). */
export const TIMER_ANNOUNCE_AT_SEC = [300, 60, 0] as const;

// Import uploads (docs/ARCHITECTURE.md, Import and OCR pipeline and File storage)
const MB = 1024 * 1024;
/** Largest file a teacher may upload. The same as PLANS.free.uploadMaxBytes. */
export const IMPORT_MAX_BYTES = 20 * MB;
/** The file types an import accepts, as sent in Content-Type. */
export const IMPORT_CONTENT_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
] as const;
export type ImportContentType = (typeof IMPORT_CONTENT_TYPES)[number];
/** The file extension (without the dot) of each accepted type. */
export const IMPORT_EXTENSIONS = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
} as const satisfies Record<ImportContentType, string>;
export type ImportExtension = (typeof IMPORT_EXTENSIONS)[ImportContentType];
/** How long a presigned upload (PUT) URL works. */
export const PRESIGN_PUT_TTL_S = 300;
/**
 * POST /api/imports must come this soon after the upload URL was made; an older upload is refused
 * and deleted. Shorter than IMPORT_UNCLAIMED_DELETE_AFTER_MS, so a sweep never deletes a file that
 * is still being checked.
 */
export const IMPORT_CLAIM_WINDOW_MS = 30 * 60 * 1000;
/** An upload that never became a job is deleted (every version) after this. */
export const IMPORT_UNCLAIMED_DELETE_AFTER_MS = 60 * 60 * 1000;
/**
 * The bucket's lifecycle rule on `imports/` deletes files this long after their upload; they no
 * longer count towards the storage limit then. Keep it equal to the rule in README.md.
 */
export const IMPORT_FILE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** How long a presigned download (GET) URL works. */
export const PRESIGN_GET_TTL_S = 600;
/** Zip-bomb guard for .docx files: total uncompressed size and number of entries. */
export const ZIP_MAX_UNCOMPRESSED = 100 * MB;
export const ZIP_MAX_ENTRIES = 1_000;

// Running imports (docs/ARCHITECTURE.md, Background work and Import and OCR pipeline)
/** import:progress goes to the teacher, and progress is written, at most once per this per job. */
export const IMPORT_PROGRESS_INTERVAL_MS = 500;
/** A job still `processing` this long after it started is stuck: at boot it is requeued once. */
export const IMPORT_STUCK_AFTER_MS = 10 * 60_000;
/** Wall-clock limit of one worker run. */
export const IMPORT_TIMEOUT_MS = 5 * 60_000;
/** CPU-time limit of one worker run (`prlimit --cpu`). */
export const IMPORT_CPU_SECONDS = 240;
/**
 * The worker's stdout is cut off, and the run failed, past this in total. Partial lines repeat
 * the drafts found so far after each OCR page, so a long scanned paper prints several copies.
 */
export const IMPORT_STDOUT_MAX_BYTES = 64 * MB;
/**
 * The longest one stdout line may be: the memory one line can hold. A done or partial line with
 * 200 drafts at the maximum lengths, every character escaped as \uXXXX, stays under it.
 */
export const IMPORT_STDOUT_LINE_MAX_BYTES = 16 * MB;
/** Wall-clock limit of one page render for the review screen (`--render-page`). */
export const IMPORT_PAGE_RENDER_TIMEOUT_MS = 20_000;

// Sockets
export const SOCKET_ACK_TIMEOUT_MS = 8_000;
/** session:end submits every open attempt before its ack, so a large class takes longer. */
export const SESSION_END_ACK_TIMEOUT_MS = 60_000;
export const CLOCK_PING_INTERVAL_MS = 60_000;
export const MAX_SOCKET_PAYLOAD_BYTES = 64 * 1024;
export const MAX_SOCKETS_PER_TEACHER = 10;
export const MAX_SOCKETS_PER_STUDENT = 3;
/** Longest duration a monitoring event may report. */
export const MAX_INTEGRITY_DURATION_MS = 86_400_000;
/** Monitoring events of one type whose client times are closer than this are one event. */
export const INTEGRITY_MERGE_MS = 1_000;
/** The window must lose the focus for longer than this before it is reported (window_blur). */
export const WINDOW_BLUR_MIN_MS = 2_000;
/** Two sockets that differ only in IP are two devices once both have been open this long. */
export const MULTIPLE_DEVICES_CONFIRM_MS = 60_000;
/** Monitoring rows kept per attempt; later events still count but store nothing. */
export const MAX_INTEGRITY_EVENTS_PER_ATTEMPT = 500;

// Live classroom (docs/SOCKET-EVENTS.md, Events: live classroom)
/** roster:update goes to a session's teachers at most once per this. */
export const ROSTER_BATCH_MS = 1_000;
/** lobby:count goes to a session's students at most once per this. */
export const LOBBY_COUNT_INTERVAL_MS = 2_000;
/** A student with no socket for this long is shown as disconnected. */
export const PRESENCE_GRACE_MS = 10_000;
/** How often connected participants' lastSeenAt is written, only while someone is connected. */
export const PRESENCE_PERSIST_MS = 30_000;

export interface RateLimit {
  max: number;
  windowMs: number;
}

// REST, per IP (SECURITY.md, Rate limits)
export const GLOBAL_IP_RATE_LIMIT: RateLimit = { max: 300, windowMs: 60_000 };
export const SIGN_UP_RATE_LIMIT: RateLimit = { max: 5, windowMs: 3_600_000 };
export const SIGN_IN_RATE_LIMIT: RateLimit = { max: 10, windowMs: 60_000 };
export const FORGOT_PASSWORD_RATE_LIMIT: RateLimit = { max: 5, windowMs: 3_600_000 };
/** Also bounds the callback, which needs the cookie that start sets. */
export const GOOGLE_START_RATE_LIMIT: RateLimit = { max: 20, windowMs: 60_000 };
/** DELETE /api/users/me, on top of the password lockout. */
export const DELETE_ACCOUNT_RATE_LIMIT: RateLimit = { max: 5, windowMs: 15 * 60_000 };
/** POST /api/student/join and /api/student/lookup together: 10 / min and 50 / hour. */
export const JOIN_RATE_LIMITS: readonly RateLimit[] = [
  { max: 10, windowMs: 60_000 },
  { max: 50, windowMs: 3_600_000 },
];
/**
 * More than `maxWrongCodes` wrong join codes within `windowMs`, across all IPs, flags join as
 * under attack for `flagMs` (docs/SECURITY.md, Student access).
 */
export const JOIN_ANOMALY = { maxWrongCodes: 200, windowMs: 60_000, flagMs: 15 * 60_000 };

// REST, per teacher account
/** verify-email and verify-email/resend together. */
export const VERIFY_EMAIL_RATE_LIMIT: RateLimit = { max: 10, windowMs: 15 * 60_000 };
/** POST /api/exams/:id/publish and POST /api/sessions/:id/duplicate, one bucket. */
export const PUBLISH_RATE_LIMIT: RateLimit = { max: 30, windowMs: 3_600_000 };
/** POST /api/imports and POST /api/imports/:id/retry, one bucket: imports started. */
export const IMPORT_RATE_LIMIT: RateLimit = { max: 10, windowMs: 3_600_000 };
/** POST /api/imports/upload-url, its own bucket: picking a file again costs no import. */
export const IMPORT_UPLOAD_URL_RATE_LIMIT: RateLimit = { max: 30, windowMs: 3_600_000 };
/** GET /api/imports/:id/pages/:n, every call, rendered or cached. */
export const IMPORT_PAGE_RENDER_RATE_LIMIT: RateLimit = { max: 120, windowMs: 3_600_000 };
/** GET /api/sessions/:id/export.xlsx and export.pdf: one bucket for both formats. */
export const EXPORT_RATE_LIMIT: RateLimit = { max: 10, windowMs: 60_000 };

// REST, per participant
/** POST /api/student/attempt/submit. Retries send the same key, so a few are plenty. */
export const SUBMIT_RATE_LIMIT: RateLimit = { max: 10, windowMs: 60_000 };
/** GET /api/student/attempt/result. */
export const RESULT_RATE_LIMIT: RateLimit = { max: 30, windowMs: 60_000 };

// REST, per email address (whether or not it has an account)
export const FORGOT_PASSWORD_EMAIL_RATE_LIMIT: RateLimit = { max: 3, windowMs: 3_600_000 };

// Per identity (teacher or participant), across all of their sockets
export const ANSWER_SAVE_RATE_LIMIT: RateLimit = { max: 20, windowMs: 5_000 };
export const INTEGRITY_RATE_LIMIT: RateLimit = { max: 20, windowMs: 10_000 };
export const CLOCK_RATE_LIMIT: RateLimit = { max: 5, windowMs: 10_000 };
export const ATTEMPT_WATCH_RATE_LIMIT: RateLimit = { max: 10, windowMs: 10_000 };
export const LIVE_WATCH_RATE_LIMIT: RateLimit = { max: 20, windowMs: 10_000 };
export const SESSION_COMMAND_RATE_LIMIT: RateLimit = { max: 10, windowMs: 10_000 };
export const REJOIN_RATE_LIMIT: RateLimit = { max: 10, windowMs: 60_000 };

// Error reports (docs/SECURITY.md, Privacy). Sentry 11 collects headers, cookies, bodies,
// query strings, user details and local variables unless told not to; both apps turn every
// category off. Each app checks this against Sentry's ExhaustiveDataCollection type, so a new
// category added by a Sentry update breaks the build instead of being collected silently.
export const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [] as never[],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  // Lines of our own source around each stack frame; no data.
  frameContextLines: 5,
};
