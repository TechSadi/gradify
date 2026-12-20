import {
  ERROR_MESSAGES,
  type ErrorCode,
  type ErrorPayload,
  MAX_SOCKETS_PER_STUDENT,
  MAX_SOCKETS_PER_TEACHER,
} from '@gradify/shared';
import type { Logger } from '@nestjs/common';
import type { ExtendedError } from 'socket.io';
import { authenticateTeacher } from '../common/guards/auth.guard';
import { authenticateStudent } from '../common/guards/student.guard';
import { AppError } from '../common/errors/appError';
import { reportError } from '../lib/sentry';
import type { TokensService } from '../modules/auth/tokens';
import type { PrismaService } from '../prisma/prisma.service';
import { participantRoom, sessionStudentsRoom, teacherRoom } from './rooms';
import type { AppSocket, SocketIdentity } from './types';

type Next = (error?: ExtendedError) => void;

// A JWT in compact form; anything else is refused before it is parsed.
const TOKEN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/;
const MAX_TOKEN_LENGTH = 4_096;

export interface SocketAuthDeps {
  prisma: Pick<PrismaService, 'user' | 'participant'>;
  tokens: Pick<TokensService, 'verifyAny' | 'bindingOf'>;
  logger: Pick<Logger, 'error'>;
  now?: () => number;
}

/** The handshake error the client gets in `connect_error` as `err.data = { code, message }`. */
export function handshakeError(code: ErrorCode, message: string = ERROR_MESSAGES[code]): Error {
  const error = new Error(message) as Error & { data: ErrorPayload };
  error.data = { code, message };
  return error;
}

/**
 * Who the handshake token belongs to (docs/SOCKET-EVENTS.md, Connecting). Teachers: the same
 * checks as AuthGuard plus a verified email, like every teacher route. Students: the same checks
 * as StudentGuard (PARTICIPANT_REPLACED, 24 h after the session ended).
 */
export async function authenticateSocket(
  token: unknown,
  deps: Pick<SocketAuthDeps, 'prisma' | 'tokens'>,
  now: number,
): Promise<SocketIdentity> {
  if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH || !TOKEN.test(token)) {
    throw new AppError('UNAUTHENTICATED');
  }
  const claims = deps.tokens.verifyAny(token);
  if (claims.typ === 'student') {
    const participant = await authenticateStudent(claims, deps.prisma, deps.tokens, now);
    return { kind: 'student', participantId: participant.id, sessionId: participant.sessionId };
  }
  const user = await authenticateTeacher(claims, deps.prisma);
  if (!user.emailVerified) throw new AppError('EMAIL_NOT_VERIFIED');
  return { kind: 'teacher', userId: user.id };
}

/** `io.use` middleware: verifies the token in `handshake.auth.token` and sets `socket.data`. */
export function socketAuth(deps: SocketAuthDeps) {
  const now = deps.now ?? Date.now;
  return (socket: AppSocket, next: Next): void => {
    const auth: unknown = socket.handshake.auth;
    const token =
      typeof auth === 'object' && auth !== null ? Reflect.get(auth, 'token') : undefined;
    authenticateSocket(token, deps, now()).then(
      (identity) => {
        socket.data = identity;
        next();
      },
      (error: unknown) => {
        if (error instanceof AppError && error.code !== 'INTERNAL_ERROR') {
          next(handshakeError(error.code, error.message));
          return;
        }
        deps.logger.error({ err: error }, 'Socket handshake failed');
        reportError(error, { method: 'socket', route: 'handshake' });
        next(handshakeError('INTERNAL_ERROR'));
      },
    );
  };
}

/** The room every socket of one identity is in; its size is the identity's open sockets. */
export function identityRoom(identity: SocketIdentity): string {
  return identity.kind === 'teacher'
    ? teacherRoom(identity.userId)
    : participantRoom(identity.participantId);
}

/** Private rooms joined on connect (docs/SOCKET-EVENTS.md, Connecting). */
export function roomsOf(identity: SocketIdentity): string[] {
  return identity.kind === 'teacher'
    ? [identityRoom(identity)]
    : [identityRoom(identity), sessionStudentsRoom(identity.sessionId)];
}

/**
 * `io.use` middleware after socketAuth: at most 10 open sockets per teacher and 3 per student.
 * The count and the join happen in one synchronous step, so two handshakes can't both take the
 * last place.
 */
export function socketCap() {
  return (socket: AppSocket, next: Next): void => {
    const identity = socket.data;
    const max = identity.kind === 'teacher' ? MAX_SOCKETS_PER_TEACHER : MAX_SOCKETS_PER_STUDENT;
    const open = socket.nsp.adapter.rooms.get(identityRoom(identity))?.size ?? 0;
    if (open >= max) {
      next(handshakeError('RATE_LIMITED'));
      return;
    }
    void socket.join(roomsOf(identity));
    next();
  };
}
