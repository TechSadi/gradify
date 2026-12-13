import { ERROR_CODES, type ErrorCode, ERROR_MESSAGES } from '@gradify/shared';

/** A failed API response. `message` is safe to show (packages/shared/src/errors.ts). */
export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status: number,
    readonly details?: unknown,
    /** From `Retry-After`, on refused requests (429). */
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The API could not be reached: offline, DNS, or the server is down. */
export class NetworkError extends Error {
  constructor() {
    super('We can’t reach the server. Check your connection and try again.');
    this.name = 'NetworkError';
  }
}

const isErrorCode = (value: unknown): value is ErrorCode =>
  typeof value === 'string' && (ERROR_CODES as string[]).includes(value);

/** Reads `{ error }` from a failed response; anything else becomes INTERNAL_ERROR. */
export async function toApiError(res: Response): Promise<ApiError> {
  const body: unknown = await res.json().catch(() => null);
  const error = (body as { error?: Record<string, unknown> } | null)?.error;
  if (error && isErrorCode(error['code'])) {
    const message =
      typeof error['message'] === 'string' ? error['message'] : ERROR_MESSAGES[error['code']];
    return new ApiError(error['code'], message, res.status, error['details'], retryAfterOf(res));
  }
  return new ApiError('INTERNAL_ERROR', ERROR_MESSAGES.INTERNAL_ERROR, res.status);
}

function retryAfterOf(res: Response): number | undefined {
  const value = res.headers.get('Retry-After');
  return value && /^\d+$/.test(value) ? Number(value) : undefined;
}

/** fetch, with failures to connect turned into NetworkError. Aborts are passed on. */
export async function fetchOrThrow(input: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new NetworkError();
  }
}
