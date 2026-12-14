import { GOOGLE_SIGN_IN_ERROR } from '@gradify/shared';
import { type ArgumentsHost, Catch, type ExceptionFilter } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AllExceptionsFilter } from '../../../common/filters/allExceptions.filter';
import { AppError } from '../../../common/errors/appError';

/** Where a Google sign-in that fails, or never starts, sends the browser. */
export const GOOGLE_FAILURE_PATH = `/signin?error=${GOOGLE_SIGN_IN_ERROR}`;

/**
 * GET /api/auth/google/start is a browser navigation: a refusal by the rate limit (a guard,
 * before the handler runs) goes back to sign-in instead of showing a JSON error page.
 * Anything else is answered as everywhere else.
 */
@Catch()
export class GoogleStartFilter implements ExceptionFilter {
  private readonly fallback = new AllExceptionsFilter();

  catch(exception: unknown, host: ArgumentsHost): void {
    if (!(exception instanceof AppError) || exception.code !== 'RATE_LIMITED') {
      return this.fallback.catch(exception, host);
    }
    const http = host.switchToHttp();
    http.getRequest<Request>().log.warn({ reason: 'rate_limited' }, 'Google sign-in did not start');
    const res = http.getResponse<Response>();
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, GOOGLE_FAILURE_PATH);
  }
}
