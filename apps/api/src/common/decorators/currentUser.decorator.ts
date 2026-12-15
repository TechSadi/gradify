import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

/** The teacher AuthGuard signed in. */
export interface AuthenticatedUser {
  id: string;
  sessionVersion: number;
  emailVerified: boolean;
}

export type AuthenticatedRequest = Request & { user?: AuthenticatedUser };

/** The signed-in teacher. Only on routes behind AuthGuard (not @Public). */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser => {
    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user;
    // A @Public route that asks for the user is a programming error.
    if (!user) throw new Error('@CurrentUser() used on a route without AuthGuard');
    return user;
  },
);
