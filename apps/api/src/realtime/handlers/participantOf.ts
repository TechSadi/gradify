import type { HandlerContext } from '../handler';
import type { SocketIdentity } from '../types';

/** The participant comes from the handshake only; what they name must be theirs. */
export function participantOf({ identity }: HandlerContext): string {
  // `kinds: ['student']` lets only students through; this narrows the type.
  return (identity as Extract<SocketIdentity, { kind: 'student' }>).participantId;
}
