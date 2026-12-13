import { type ApiErrorBody, ERROR_MESSAGES, type ErrorCode } from '@gradify/shared';
import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthenticatedRequest } from '../decorators/currentUser.decorator';
import { reportError } from '../../lib/sentry';
import { AppError } from '../errors/appError';

const CODE_BY_STATUS: Record<number, ErrorCode> = {
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  429: 'RATE_LIMITED',
};

/** Every REST error leaves through here. Only AppError messages and details reach the client. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const { status, body } = toResponse(exception);

    if (status >= 500) {
      const req = http.getRequest<AuthenticatedRequest>();
      // The `code` field is redacted in logs, so the system code gets its own name.
      req.log.error({ err: exception, errorCode: systemCode(exception) }, 'Unhandled error');
      reportError(exception, {
        method: req.method,
        route: routeTemplate(req),
        userId: req.user?.id,
      });
    }

    if (res.headersSent) {
      // A response that was already streaming can't be replaced. Cut it so it looks failed.
      res.destroy();
      return;
    }
    if (exception instanceof AppError && exception.retryAfterSec !== undefined) {
      res.setHeader('Retry-After', String(exception.retryAfterSec));
    }
    res.status(status).json(body);
  }
}

function toResponse(exception: unknown): { status: number; body: ApiErrorBody } {
  if (exception instanceof AppError && exception.code !== 'INTERNAL_ERROR') {
    const { status, code, message, details } = exception;
    return {
      status,
      body: { error: { code, message, ...(details === undefined ? {} : { details }) } },
    };
  }
  const status = httpStatus(exception);
  const code = status >= 500 ? 'INTERNAL_ERROR' : (CODE_BY_STATUS[status] ?? 'VALIDATION_ERROR');
  return { status, body: { error: { code, message: ERROR_MESSAGES[code] } } };
}

/** Nest exceptions, and the http-errors that Express and its body parser throw, carry a status. */
function httpStatus(exception: unknown): number {
  if (exception instanceof HttpException) return exception.getStatus();
  if (exception instanceof Error && 'expose' in exception && 'statusCode' in exception) {
    const { statusCode } = exception;
    if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 600) return statusCode;
  }
  return 500;
}

function systemCode(exception: unknown): string | undefined {
  return exception instanceof Error && 'code' in exception && typeof exception.code === 'string'
    ? exception.code
    : undefined;
}

/** Express keeps the matched route, such as /api/exams/:examId; unmatched requests have none. */
function routeTemplate(req: Request): string | undefined {
  const route: unknown = req.route;
  if (typeof route !== 'object' || route === null || !('path' in route)) return undefined;
  return typeof route.path === 'string' ? route.path : undefined;
}
