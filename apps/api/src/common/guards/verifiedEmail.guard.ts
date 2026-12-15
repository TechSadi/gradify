import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ALLOW_UNVERIFIED_KEY } from '../decorators/allowUnverified.decorator';
import type { AuthenticatedRequest } from '../decorators/currentUser.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AppError } from '../errors/appError';
import { isMarked } from './auth.guard';

/** Runs after AuthGuard. A teacher must verify their email before anything but @AllowUnverified. */
@Injectable()
export class VerifiedEmailGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (isMarked(this.reflector, IS_PUBLIC_KEY, context)) return true;
    if (isMarked(this.reflector, ALLOW_UNVERIFIED_KEY, context)) return true;

    const { user } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!user?.emailVerified) throw new AppError('EMAIL_NOT_VERIFIED');
    return true;
  }
}
