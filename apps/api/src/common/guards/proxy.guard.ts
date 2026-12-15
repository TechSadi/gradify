import { createHash, timingSafeEqual } from 'node:crypto';
import { PROXY_SECRET_HEADER } from '@gradify/shared';
import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ENV, type Env } from '../../config/env';
import { ALLOW_DIRECT_KEY } from '../decorators/allowDirect.decorator';
import { AppError } from '../errors/appError';
import { isMarked } from './auth.guard';

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/**
 * Runs before the rate limits, which trust X-Forwarded-For. Someone calling the API's own
 * address could write any IP address there, so only requests with the secret that the web app's
 * middleware adds get further. Off without PROXY_SECRET (local development).
 */
@Injectable()
export class ProxyGuard implements CanActivate {
  private readonly expected: Buffer | undefined;

  constructor(
    private readonly reflector: Reflector,
    @Inject(ENV) env: Pick<Env, 'PROXY_SECRET'>,
  ) {
    this.expected = env.PROXY_SECRET ? sha256(env.PROXY_SECRET) : undefined;
  }

  canActivate(context: ExecutionContext): boolean {
    if (!this.expected || isMarked(this.reflector, ALLOW_DIRECT_KEY, context)) return true;
    const sent = context.switchToHttp().getRequest<Request>().headers[PROXY_SECRET_HEADER];
    if (typeof sent === 'string' && timingSafeEqual(sha256(sent), this.expected)) return true;
    throw new AppError('FORBIDDEN');
  }
}
