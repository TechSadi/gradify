import type { SessionCommandsService } from '../../modules/live/sessionCommands.service';
import { defineHandler, type SocketHandler } from '../handler';
import { teacherOf } from './live.handlers';

/**
 * The teacher's session commands (docs/SOCKET-EVENTS.md, Events: live classroom). The service
 * checks ownership under the session's lock; the rate limit is SESSION_COMMAND_RATE_LIMIT
 * (REJOIN_RATE_LIMIT for participant:allow-rejoin).
 */
export function sessionHandlers(commands: SessionCommandsService): SocketHandler[] {
  return [
    defineHandler('session:start', { kinds: ['teacher'] }, ({ sessionId }, context) =>
      commands.start(teacherOf(context), sessionId),
    ),
    defineHandler('session:pause', { kinds: ['teacher'] }, ({ sessionId }, context) =>
      commands.pause(teacherOf(context), sessionId),
    ),
    defineHandler('session:resume', { kinds: ['teacher'] }, ({ sessionId }, context) =>
      commands.resume(teacherOf(context), sessionId),
    ),
    defineHandler('session:end', { kinds: ['teacher'] }, ({ sessionId }, context) =>
      commands.end(teacherOf(context), sessionId),
    ),
    defineHandler(
      'participant:allow-rejoin',
      { kinds: ['teacher'] },
      ({ sessionId, participantId }, context) =>
        commands.allowRejoin(teacherOf(context), sessionId, participantId),
    ),
  ] as SocketHandler[];
}
