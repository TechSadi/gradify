import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { ENV, type Env } from '../../config/env';
import { AppError } from '../errors/appError';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Defence in depth against cross-site requests (docs/SECURITY.md, Deployment model): a
 * request that can change state must come from APP_ORIGIN. A missing Origin is refused too;
 * browsers always send one on these methods.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  constructor(@Inject(ENV) private readonly env: Pick<Env, 'APP_ORIGIN'>) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(req.method)) return true;
    if (req.headers.origin === this.env.APP_ORIGIN) return true;
    throw new AppError('FORBIDDEN');
  }
}
