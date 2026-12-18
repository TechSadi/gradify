import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { TokensService } from '../../modules/auth/tokens';
import { ACCESS_SELECT, accessExpired } from '../../modules/student/access';
import { PrismaService } from '../../prisma/prisma.service';
import type { StudentRequest } from '../decorators/currentParticipant.decorator';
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

    const claims = this.tokens.verifyStudent(token);
    const participant = await this.prisma.participant.findFirst({
      where: { id: claims.participantId, sessionId: claims.sessionId },
      select: { id: true, sessionId: true, tokenHash: true, session: { select: ACCESS_SELECT } },
    });
    if (!participant) throw new AppError('UNAUTHENTICATED');
    if (this.tokens.bindingOf(participant.tokenHash) !== claims.binding) {
      throw new AppError('PARTICIPANT_REPLACED');
    }
    if (accessExpired(participant.session, Date.now())) throw new AppError('UNAUTHENTICATED');

    req.participant = { id: participant.id, sessionId: participant.sessionId };
    return true;
  }
}
