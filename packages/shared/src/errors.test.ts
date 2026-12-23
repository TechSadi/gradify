import { describe, expect, it } from 'vitest';
import { ERROR_CODES, ERROR_MESSAGES } from './errors';

// Every code named in ARCHITECTURE.md, SECURITY.md and SOCKET-EVENTS.md.
const DOCUMENTED_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHENTICATED',
  'TOKEN_EXPIRED',
  'FORBIDDEN',
  'NOT_FOUND',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'EMAIL_TAKEN',
  'INVALID_CREDENTIALS',
  'ACCOUNT_LOCKED',
  'EMAIL_NOT_VERIFIED',
  'CODE_INVALID',
  'CODE_EXPIRED',
  'TOO_MANY_ATTEMPTS',
  'REFRESH_TOKEN_REUSED',
  'RESET_TOKEN_INVALID',
  'EXAM_INVALID',
  'EXAM_IN_USE',
  'LIMIT_REACHED',
  'CODE_NOT_FOUND',
  'EXAM_NOT_OPEN',
  'EXAM_CLOSED',
  'LATE_JOIN_OFF',
  'SESSION_FULL',
  'NAME_TAKEN',
  'PARTICIPANT_REPLACED',
  'SESSION_PAUSED',
  'DEADLINE_PASSED',
  'ATTEMPT_SUBMITTED',
  'ATTEMPT_IN_PROGRESS',
  'QUESTION_NOT_IN_EXAM',
  'RESPONSE_INVALID',
  'INVALID_TRANSITION',
  'NO_STUDENTS',
  'NO_STUDENTS_CONNECTED',
  'IMPORT_FILE_INVALID',
  'IMPORT_FAILED',
  'STORAGE_UNAVAILABLE',
  'IMPORT_NOT_RETRYABLE',
  'IMPORT_DRAFT_INVALID',
  'IMPORT_NOT_IN_REVIEW',
  'IMPORT_PAGE_UNAVAILABLE',
  'IMPORT_NOTHING_APPROVED',
];

describe('errors', () => {
  it('has exactly the documented codes, with no repeats', () => {
    expect([...ERROR_CODES].sort()).toEqual([...DOCUMENTED_CODES].sort());
  });

  it.each(ERROR_CODES)('%s has a default message', (code) => {
    expect(ERROR_MESSAGES[code].trim()).not.toBe('');
  });

  it('tells the teacher to upload again when an import can’t be retried', () => {
    expect(ERROR_MESSAGES.IMPORT_NOT_RETRYABLE).toBe(
      'This import can’t be retried. Upload the file again.',
    );
  });

  it('has sentence-case messages for the import review errors', () => {
    expect(ERROR_MESSAGES.IMPORT_DRAFT_INVALID).toBe('Fix this question before approving it.');
    expect(ERROR_MESSAGES.IMPORT_NOT_IN_REVIEW).toBe(
      'This import can’t be changed now. Refresh to see where it is.',
    );
    expect(ERROR_MESSAGES.IMPORT_PAGE_UNAVAILABLE).toBe('We couldn’t show this page.');
    expect(ERROR_MESSAGES.IMPORT_NOTHING_APPROVED).toBe('Approve at least one question first.');
  });

  it('never explains an internal error', () => {
    expect(ERROR_MESSAGES.INTERNAL_ERROR).toBe('Something went wrong.');
  });
});
