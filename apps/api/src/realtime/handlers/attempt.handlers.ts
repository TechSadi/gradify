import type { AttemptsService } from '../../modules/attempts/attempts.service';
import { defineHandler, type HandlerContext, type SocketHandler } from '../handler';
import type { SocketIdentity } from '../types';

/** The participant comes from the handshake only; the attempt must be theirs. */
function participantOf({ identity }: HandlerContext): string {
  // `kinds: ['student']` lets only students through; this narrows the type.
  return (identity as Extract<SocketIdentity, { kind: 'student' }>).participantId;
}

/** Taking the exam (docs/SOCKET-EVENTS.md, Events: taking the exam). */
export function attemptHandlers(attempts: AttemptsService): SocketHandler[] {
  return [
    defineHandler('attempt:watch', { kinds: ['student'] }, (payload, context) =>
      attempts.watch(participantOf(context), payload.attemptId),
    ),
    defineHandler('answer:save', { kinds: ['student'] }, (payload, context) =>
      attempts.saveAnswer(participantOf(context), payload),
    ),
  ] as SocketHandler[];
}
