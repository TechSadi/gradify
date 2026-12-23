import { ERROR_CODES, ERROR_MESSAGES } from '@gradify/shared';
import { AppError } from './appError';

describe('AppError', () => {
  it('uses the shared default message', () => {
    const error = new AppError('NOT_FOUND');

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe(ERROR_MESSAGES.NOT_FOUND);
    expect(error.status).toBe(404);
  });

  it('accepts a more specific message, details and a cause', () => {
    const cause = new Error('low level');
    const error = new AppError('LIMIT_REACHED', {
      message: 'Too many.',
      details: { max: 5 },
      cause,
    });

    expect(error).toMatchObject({ message: 'Too many.', details: { max: 5 }, cause });
  });

  it('can say when to try again, as whole seconds of at least 1', () => {
    expect(new AppError('RATE_LIMITED', { retryAfterMs: 41_200 }).retryAfterSec).toBe(42);
    expect(new AppError('RATE_LIMITED', { retryAfterMs: 0 }).retryAfterSec).toBe(1);
    expect(new AppError('RATE_LIMITED').retryAfterSec).toBeUndefined();
  });

  // Statuses fixed by the endpoint table in ARCHITECTURE.md.
  it.each([
    ['VALIDATION_ERROR', 400],
    ['EMAIL_TAKEN', 409],
    ['RATE_LIMITED', 429],
    ['CODE_INVALID', 400],
    ['CODE_EXPIRED', 400],
    ['TOO_MANY_ATTEMPTS', 429],
    ['UNAUTHENTICATED', 401],
    ['REFRESH_TOKEN_REUSED', 401],
    ['RESET_TOKEN_INVALID', 400],
    ['INVALID_CREDENTIALS', 401],
    ['ACCOUNT_LOCKED', 423],
    ['TOKEN_EXPIRED', 401],
    ['EMAIL_NOT_VERIFIED', 403],
    ['IMPORT_DRAFT_INVALID', 422],
    ['IMPORT_NOT_IN_REVIEW', 409],
    ['IMPORT_PAGE_UNAVAILABLE', 422],
    ['IMPORT_NOTHING_APPROVED', 409],
  ] as const)('%s answers %i', (code, status) => {
    expect(new AppError(code).status).toBe(status);
  });

  it('only INTERNAL_ERROR and STORAGE_UNAVAILABLE are server errors', () => {
    const serverErrors = ERROR_CODES.filter((code) => new AppError(code).status >= 500);

    expect(serverErrors).toEqual(['INTERNAL_ERROR', 'STORAGE_UNAVAILABLE']);
    expect(new AppError('STORAGE_UNAVAILABLE').status).toBe(503);
  });
});
