import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type AccessClaims, TokensService } from '../../modules/auth/tokens';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedRequest, AuthenticatedUser } from '../decorators/currentUser.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AppError } from '../errors/appError';

export const BEARER = /^Bearer ([A-Za-z0-9_.-]+)$/;

/**
 * Every route needs a teacher access token unless it is @Public. The session version is
 * checked against the database on every request, so "sign out everywhere" takes effect at once.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokensService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (isMarked(this.reflector, IS_PUBLIC_KEY, context)) return true;

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = BEARER.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw new AppError('UNAUTHENTICATED');

    req.user = await authenticateTeacher(this.tokens.verifyAccess(token), this.prisma);
    return true;
  }
}

/**
 * The checks behind a teacher access token, shared by AuthGuard and the Socket.IO handshake:
 * the account exists and the session version matches (so "sign out everywhere" takes effect).
 */
export async function authenticateTeacher(
  claims: AccessClaims,
  prisma: Pick<PrismaService, 'user'>,
): Promise<AuthenticatedUser> {
  const user = await prisma.user.findFirst({
    where: { id: claims.userId, deletedAt: null },
    select: { id: true, sessionVersion: true, emailVerifiedAt: true },
  });
  if (!user || user.sessionVersion !== claims.sessionVersion) {
    throw new AppError('UNAUTHENTICATED');
  }
  return {
    id: user.id,
    sessionVersion: user.sessionVersion,
    emailVerified: user.emailVerifiedAt !== null,
  };
}

export function isMarked(reflector: Reflector, key: string, context: ExecutionContext): boolean {
  return (
    reflector.getAllAndOverride<boolean | undefined>(key, [
      context.getHandler(),
      context.getClass(),
    ]) === true
  );
}
