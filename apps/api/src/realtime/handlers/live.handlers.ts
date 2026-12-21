import type { LiveService } from '../../modules/live/live.service';
import { defineHandler, type HandlerContext, type SocketHandler } from '../handler';
import { sessionTeachersRoom } from '../rooms';
import type { SocketIdentity } from '../types';

/** The teacher comes from the handshake only; the session must be theirs. */
export function teacherOf({ identity }: HandlerContext): string {
  // `kinds: ['teacher']` lets only teachers through; this narrows the type.
  return (identity as Extract<SocketIdentity, { kind: 'teacher' }>).userId;
}

/** The teacher's live view (docs/SOCKET-EVENTS.md, Events: live classroom). */
export function liveHandlers(live: LiveService): SocketHandler[] {
  return [
    defineHandler('live:watch', { kinds: ['teacher'] }, async ({ sessionId }, context) => {
      const userId = teacherOf(context);
      const room = sessionTeachersRoom(sessionId);
      // Ownership first; then join before reading, so no change falls between the snapshot
      // and the first roster:update.
      await live.assertOwner(userId, sessionId);
      await context.socket.join(room);
      try {
        return await live.snapshot(userId, sessionId);
      } catch (error) {
        await context.socket.leave(room);
        throw error;
      }
    }),
    defineHandler('live:unwatch', { kinds: ['teacher'] }, async ({ sessionId }, context) => {
      await live.assertOwner(teacherOf(context), sessionId);
      await context.socket.leave(sessionTeachersRoom(sessionId));
      return {};
    }),
  ] as SocketHandler[];
}
