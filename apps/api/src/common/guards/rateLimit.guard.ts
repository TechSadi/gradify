import { GLOBAL_IP_RATE_LIMIT } from '@gradify/shared';
import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import {
  GLOBAL_RATE_LIMIT_STORE,
  type HitResult,
  RATE_LIMIT_STORE,
  type RateLimitStore,
  rateLimitKey,
} from '../../lib/redis';
import {
  RATE_LIMIT_KEY,
  type RouteRateLimit,
  SKIP_GLOBAL_RATE_LIMIT_KEY,
} from '../decorators/rateLimit.decorator';
import { AppError } from '../errors/appError';
import { isMarked } from './auth.guard';

/**
 * The first guard. The global per-IP limit counts in memory (one instance, and it keeps
 * ordinary requests off the Upstash budget); @RateLimit route limits count in Redis.
 * The IP comes from req.ip, which honours TRUST_PROXY_HOPS.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(GLOBAL_RATE_LIMIT_STORE) private readonly globalStore: RateLimitStore,
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const ip = http.getRequest<Request>().ip ?? 'unknown';
    const res = http.getResponse<Response>();

    if (!isMarked(this.reflector, SKIP_GLOBAL_RATE_LIMIT_KEY, context)) {
      const { max, windowMs } = GLOBAL_IP_RATE_LIMIT;
      refuseIfOver(res, await this.globalStore.hit(rateLimitKey('global', ip), max, windowMs));
    }

    const route = this.reflector.getAllAndOverride<RouteRateLimit | undefined>(RATE_LIMIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (route) {
      const key = rateLimitKey(route.name, ip);
      refuseIfOver(res, await this.store.hit(key, route.max, route.windowMs));
    }
    return true;
  }
}

function refuseIfOver(res: Response, result: HitResult): void {
  if (result.allowed) return;
  res.setHeader('Retry-After', String(Math.max(1, Math.ceil(result.retryAfterMs / 1000))));
  throw new AppError('RATE_LIMITED');
}
