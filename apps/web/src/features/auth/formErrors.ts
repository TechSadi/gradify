import type { ValidationErrorDetail } from '@gradify/shared';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { ApiError, NetworkError } from '@/lib/api';

const ERROR_MESSAGE_FALLBACK = 'Something went wrong.';

const isDetailList = (value: unknown): value is ValidationErrorDetail[] =>
  Array.isArray(value) &&
  value.every(
    (item) =>
      typeof (item as ValidationErrorDetail | null)?.path === 'string' &&
      typeof (item as ValidationErrorDetail).message === 'string',
  );

/**
 * Puts VALIDATION_ERROR details on the fields they name. Returns false when the error is not
 * about known fields, so the caller shows it in the form alert instead.
 */
export function setFieldErrors<T extends FieldValues>(
  error: unknown,
  fields: readonly Path<T>[],
  setError: UseFormSetError<T>,
): boolean {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_ERROR') return false;
  if (!isDetailList(error.details)) return false;
  const names: readonly string[] = fields;
  const known = error.details.filter((detail) => names.includes(detail.path));
  known.forEach((detail, index) =>
    setError(
      detail.path as Path<T>,
      { type: 'server', message: detail.message },
      { shouldFocus: index === 0 },
    ),
  );
  return known.length > 0;
}

/** The message to show for any failure: the API's (safe to show) or the network one. */
export function messageOf(error: unknown): string {
  if (error instanceof ApiError || error instanceof NetworkError) return error.message;
  return ERROR_MESSAGE_FALLBACK;
}
