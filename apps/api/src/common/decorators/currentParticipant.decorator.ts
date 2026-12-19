import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

/** The student StudentGuard let in: one participant of one session. */
export interface AuthenticatedParticipant {
  id: string;
  sessionId: string;
}

export type StudentRequest = Request & { participant?: AuthenticatedParticipant };

/** The student. Only on routes behind StudentGuard. */
export const CurrentParticipant = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedParticipant => {
    const participant = context.switchToHttp().getRequest<StudentRequest>().participant;
    // A route without StudentGuard that asks for the participant is a programming error.
    if (!participant) throw new Error('@CurrentParticipant() used on a route without StudentGuard');
    return participant;
  },
);
