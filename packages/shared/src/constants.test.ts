import { describe, expect, it } from 'vitest';
import * as constants from './constants';
import { PLANS } from './plans';

describe('constants', () => {
  it('match the values decided in the docs', () => {
    expect(constants).toMatchObject({
      JOIN_CODE_LENGTH: 6,
      MAX_STUDENTS_PER_SESSION: 150,
      MIN_PASSWORD_LENGTH: 10,
      MAX_PASSWORD_LENGTH: 128,
      EMAIL_CODE_LENGTH: 6,
      EMAIL_CODE_RESEND_COOLDOWN_SEC: 60,
      EMAIL_CODE_TTL_MIN: 15,
      EMAIL_CODE_MAX_ATTEMPTS: 5,
      RESET_TOKEN_LENGTH: 43,
      PASSWORD_RESET_TTL_MIN: 30,
      PASSWORD_RESET_RESEND_COOLDOWN_SEC: 60,
      MIN_STUDENT_NAME_LENGTH: 2,
      MAX_STUDENT_NAME_LENGTH: 60,
      MIN_MCQ_OPTIONS: 2,
      MAX_MCQ_OPTIONS: 6,
      MAX_ACCEPTED_ANSWERS: 10,
      MAX_ACCEPTED_ANSWER_LENGTH: 100,
      MIN_QUESTION_POINTS: 1,
      MAX_QUESTION_POINTS: 100,
      MAX_BLANK_ANSWER_LENGTH: 500,
      ONE_MINUTE_WARNING_MS: 60_000,
      TIMER_ANNOUNCE_AT_SEC: [300, 60, 0],
      MIN_TIME_LIMIT_SEC: 60,
      MAX_TIME_LIMIT_SEC: 28_800,
      MAX_EXAM_TITLE_LENGTH: 150,
      MAX_COURSE_LENGTH: 100,
      MAX_INSTRUCTIONS_LENGTH: 2_000,
      MAX_STEM_LENGTH: 2_000,
      MAX_OPTION_LENGTH: 500,
      MAX_EXPLANATION_LENGTH: 2_000,
      AUTOSAVE_DEBOUNCE_MS: 400,
      GRACE_SEC: 5,
      MAX_GRACE_SEC: 30,
      REJOIN_WINDOW_MIN: 10,
      SOCKET_ACK_TIMEOUT_MS: 8_000,
      SESSION_END_ACK_TIMEOUT_MS: 60_000,
      CLOCK_PING_INTERVAL_MS: 60_000,
      MAX_SOCKET_PAYLOAD_BYTES: 65_536,
      MAX_SOCKETS_PER_TEACHER: 10,
      MAX_SOCKETS_PER_STUDENT: 3,
      TEACHER_TOKEN_TYPE: 'teacher',
      REFRESH_COOKIE: 'gr_refresh',
      SIGNED_IN_COOKIE: 'gr_si',
      GOOGLE_OAUTH_COOKIE: 'gr_oauth',
      GOOGLE_OAUTH_TTL_MIN: 10,
      GOOGLE_SIGN_IN_ERROR: 'google',
      GOOGLE_START_RATE_LIMIT: { max: 20, windowMs: 60_000 },
      GOOGLE_LINK_PARAM: 'google',
      GOOGLE_LINK_RESULTS: ['linked', 'taken', 'error'],
      SESSION_REFRESH_TTL_HOURS: 12,
      STUDENT_TOKEN_TYPE: 'student',
      PARTICIPANT_COOKIE_PREFIX: 'gr_pt_',
      PARTICIPANT_COOKIE_GRACE_HOURS: 24,
      LIVE_PARTICIPANT_COOKIE_HOURS: 48,
    });
  });

  it('match the sign-in lockout and REST limits in SECURITY.md', () => {
    expect(constants.SIGN_IN_LOCKOUT).toEqual({
      maxFailures: 5,
      windowMs: 900_000,
      lockMs: 900_000,
    });
    expect(constants.GLOBAL_IP_RATE_LIMIT).toEqual({ max: 300, windowMs: 60_000 });
    expect(constants.SIGN_UP_RATE_LIMIT).toEqual({ max: 5, windowMs: 3_600_000 });
    expect(constants.SIGN_IN_RATE_LIMIT).toEqual({ max: 10, windowMs: 60_000 });
    expect(constants.VERIFY_EMAIL_RATE_LIMIT).toEqual({ max: 10, windowMs: 900_000 });
    expect(constants.FORGOT_PASSWORD_RATE_LIMIT).toEqual({ max: 5, windowMs: 3_600_000 });
    expect(constants.FORGOT_PASSWORD_EMAIL_RATE_LIMIT).toEqual({ max: 3, windowMs: 3_600_000 });
    expect(constants.DELETE_ACCOUNT_RATE_LIMIT).toEqual({ max: 5, windowMs: 900_000 });
    expect(constants.JOIN_RATE_LIMITS).toEqual([
      { max: 10, windowMs: 60_000 },
      { max: 50, windowMs: 3_600_000 },
    ]);
    expect(constants.JOIN_ANOMALY).toEqual({
      maxWrongCodes: 200,
      windowMs: 60_000,
      flagMs: 900_000,
    });
  });

  it('match the rate limit table in SOCKET-EVENTS.md', () => {
    expect(constants.ANSWER_SAVE_RATE_LIMIT).toEqual({ max: 20, windowMs: 5_000 });
    expect(constants.INTEGRITY_RATE_LIMIT).toEqual({ max: 20, windowMs: 10_000 });
    expect(constants.CLOCK_RATE_LIMIT).toEqual({ max: 5, windowMs: 10_000 });
    expect(constants.ATTEMPT_WATCH_RATE_LIMIT).toEqual({ max: 10, windowMs: 10_000 });
    expect(constants.LIVE_WATCH_RATE_LIMIT).toEqual({ max: 20, windowMs: 10_000 });
    expect(constants.SESSION_COMMAND_RATE_LIMIT).toEqual({ max: 10, windowMs: 10_000 });
    expect(constants.REJOIN_RATE_LIMIT).toEqual({ max: 10, windowMs: 60_000 });
  });

  it('match the monitoring rules in ARCHITECTURE.md', () => {
    expect(constants.INTEGRITY_MERGE_MS).toBe(1_000);
    expect(constants.WINDOW_BLUR_MIN_MS).toBe(2_000);
    expect(constants.MULTIPLE_DEVICES_CONFIRM_MS).toBe(60_000);
    expect(constants.MAX_INTEGRITY_EVENTS_PER_ATTEMPT).toBe(500);
  });

  it('match the submit limits and the deadline scheduler', () => {
    expect(constants.SUBMIT_RATE_LIMIT).toEqual({ max: 10, windowMs: 60_000 });
    expect(constants.RESULT_RATE_LIMIT).toEqual({ max: 30, windowMs: 60_000 });
    expect(constants.SWEEP_INTERVAL_MS).toBe(15_000);
    // The longest delay setTimeout takes; longer ones fire at once.
    expect(constants.MAX_TIMEOUT_MS).toBe(2_147_483_647);
  });

  it('match the upload rules in ARCHITECTURE.md and SECURITY.md', () => {
    expect(constants.IMPORT_MAX_BYTES).toBe(20 * 1024 * 1024);
    expect(constants.IMPORT_MAX_BYTES).toBe(PLANS.free.uploadMaxBytes);
    expect(constants.IMPORT_CONTENT_TYPES).toEqual([
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ]);
    expect(Object.values(constants.IMPORT_EXTENSIONS)).toEqual(['pdf', 'docx']);
    expect(constants.PRESIGN_PUT_TTL_S).toBe(300);
    expect(constants.PRESIGN_GET_TTL_S).toBe(600);
    expect(constants.IMPORT_CLAIM_WINDOW_MS).toBe(30 * 60 * 1000);
    expect(constants.IMPORT_UNCLAIMED_DELETE_AFTER_MS).toBe(60 * 60 * 1000);
    expect(constants.IMPORT_FILE_RETENTION_MS).toBe(30 * 24 * 60 * 60 * 1000);
    expect(constants.IMPORT_CLAIM_WINDOW_MS).toBeLessThan(
      constants.IMPORT_UNCLAIMED_DELETE_AFTER_MS,
    );
    expect(constants.ZIP_MAX_UNCOMPRESSED).toBe(100 * 1024 * 1024);
    expect(constants.ZIP_MAX_ENTRIES).toBe(1_000);
    expect(constants.IMPORT_RATE_LIMIT).toEqual({ max: 10, windowMs: 3_600_000 });
    expect(constants.IMPORT_UPLOAD_URL_RATE_LIMIT).toEqual({ max: 30, windowMs: 3_600_000 });
    expect(constants.IMPORT_PAGE_RENDER_RATE_LIMIT).toEqual({ max: 120, windowMs: 3_600_000 });
  });

  it('match the export limit in SECURITY.md (10 / min / teacher)', () => {
    expect(constants.EXPORT_RATE_LIMIT).toEqual({ max: 10, windowMs: 60_000 });
  });

  it('match the import runner limits in ARCHITECTURE.md and SOCKET-EVENTS.md', () => {
    expect(constants.IMPORT_PROGRESS_INTERVAL_MS).toBe(500);
    expect(constants.IMPORT_STUCK_AFTER_MS).toBe(10 * 60_000);
    expect(constants.IMPORT_TIMEOUT_MS).toBe(5 * 60_000);
    expect(constants.IMPORT_CPU_SECONDS).toBe(240);
    expect(constants.IMPORT_STDOUT_MAX_BYTES).toBe(64 * 1024 * 1024);
    expect(constants.IMPORT_STDOUT_LINE_MAX_BYTES).toBe(16 * 1024 * 1024);
    expect(constants.IMPORT_PAGE_RENDER_TIMEOUT_MS).toBe(20_000);
  });

  it('match the live classroom timings in SOCKET-EVENTS.md and ARCHITECTURE.md', () => {
    expect(constants.ROSTER_BATCH_MS).toBe(1_000);
    expect(constants.LOBBY_COUNT_INTERVAL_MS).toBe(2_000);
    expect(constants.PRESENCE_GRACE_MS).toBe(10_000);
    expect(constants.PRESENCE_PERSIST_MS).toBe(30_000);
  });

  it('lets Sentry collect no request, user or variable data', () => {
    const { frameContextLines, httpBodies, ...rest } = constants.SENTRY_DATA_COLLECTION;
    const leaves = Object.values(rest).flatMap((value) =>
      typeof value === 'object' ? Object.values(value) : [value],
    );

    expect(httpBodies).toEqual([]);
    expect(leaves.length).toBeGreaterThan(0);
    expect(leaves.every((value) => value === false)).toBe(true);
    expect(frameContextLines).toBe(5);
  });
});
