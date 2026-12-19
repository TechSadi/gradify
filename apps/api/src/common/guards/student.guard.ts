import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { type StudentClaims, TokensService } from '../../modules/auth/tokens';
import { ACCESS_SELECT, accessExpired } from '../../modules/student/access';
import { PrismaService } from '../../prisma/prisma.service';
import type {
  AuthenticatedParticipant,
  StudentRequest,
} from '../decorators/currentParticipant.decorator';
import { AppError } from '../errors/appError';
import { BEARER } from './auth.guard';

/**
 * For student routes, which are also @Public (no teacher): needs a student access token whose
 * participant still exists in that session, still holds the participant token the access token
 * was issued for, and whose session ended less than 24 h ago.
 */
@Injectable()
export class StudentGuard implements CanActivate {
  constructor(
    private readonly tokens: TokensService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<StudentRequest>();
    const token = BEARER.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw new AppError('UNAUTHENTICATED');

    req.participant = await authenticateStudent(
      this.tokens.verifyStudent(token),
      this.prisma,
      this.tokens,
      Date.now(),
    );
    return true;
  }
}

/**
 * The checks behind a student access token, shared by StudentGuard and the Socket.IO handshake:
 * the participant still exists in that session, still holds the participant token the access
 * token was issued for (else PARTICIPANT_REPLACED), and the session ended less than 24 h ago.
 */
export async function authenticateStudent(
  claims: StudentClaims,
  prisma: Pick<PrismaService, 'participant'>,
  tokens: Pick<TokensService, 'bindingOf'>,
  now: number,
): Promise<AuthenticatedParticipant> {
  const participant = await prisma.participant.findFirst({
    where: { id: claims.participantId, sessionId: claims.sessionId },
    select: { id: true, sessionId: true, tokenHash: true, session: { select: ACCESS_SELECT } },
  });
  if (!participant) throw new AppError('UNAUTHENTICATED');
  if (tokens.bindingOf(participant.tokenHash) !== claims.binding) {
    throw new AppError('PARTICIPANT_REPLACED');
  }
  if (accessExpired(participant.session, now)) throw new AppError('UNAUTHENTICATED');
  return { id: participant.id, sessionId: participant.sessionId };
}
