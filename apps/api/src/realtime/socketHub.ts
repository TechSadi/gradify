import type { ServerEventName, ServerEventPayloads } from '@gradify/shared';
import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { reportError } from '../lib/sentry';
import { participantRoom, sessionStudentsRoom, sessionTeachersRoom, teacherRoom } from './rooms';
import type { AppServer } from './types';

export interface RoomEmitter {
  emit<E extends ServerEventName>(event: E, payload: ServerEventPayloads[E]): void;
}

const NOWHERE: RoomEmitter = { emit: () => undefined };

/**
 * The Socket.IO server for services that send events (docs/ARCHITECTURE.md, Request flow).
 * RealtimeGateway attaches it on bootstrap. Services inject this instead of the gateway, which
 * needs them for its handlers. Before the server starts and after it closes, events go nowhere:
 * clients learn the state on their next `attempt:watch` or REST read.
 */
@Injectable()
export class SocketHub {
  private readonly logger = new Logger('SocketHub');
  private io: AppServer | null = null;

  attach(io: AppServer): void {
    this.io = io;
  }

  detach(): void {
    this.io = null;
  }

  /** Every socket of one teacher (the room joined on connect, socketAuth.ts): all their pages. */
  toTeacher(userId: string): RoomEmitter {
    return this.to(teacherRoom(userId));
  }

  /** Every socket of one student (the room joined on connect, socketAuth.ts). */
  toParticipant(participantId: string): RoomEmitter {
    return this.to(participantRoom(participantId));
  }

  /** The owner's sockets watching the session's live view (live:watch). */
  toSessionTeachers(sessionId: string): RoomEmitter {
    return this.to(sessionTeachersRoom(sessionId));
  }

  /** Every student socket of the session (the room joined on connect, socketAuth.ts). */
  toSessionStudents(sessionId: string): RoomEmitter {
    return this.to(sessionStudentsRoom(sessionId));
  }

  /**
   * The student continued on another device (docs/SOCKET-EVENTS.md, participant:replaced): the
   * old device's sockets get the event, then the server closes them. Their token no longer
   * matches, so reconnecting is refused with PARTICIPANT_REPLACED.
   */
  replaceParticipant(participantId: string): void {
    const io = this.io;
    if (!io) return;
    const room = participantRoom(participantId);
    io.to(room).emit('participant:replaced', {});
    io.in(room).disconnectSockets(true);
  }

  /**
   * The teacher's sessions ended (docs/SECURITY.md, Authentication): closes their open sockets,
   * whose token was checked only when they connected. Call it once the new `sessionVersion` is
   * committed, so reconnecting with the old token is refused. Never throws: the sessions have
   * ended already, so the request that ended them must succeed.
   */
  disconnectTeacher(userId: string): void {
    try {
      this.io?.in(teacherRoom(userId)).disconnectSockets(true);
    } catch (error) {
      this.logger.error({ err: error, userId }, 'Closing the teacher’s sockets failed');
      reportError(error, { method: 'socket', route: 'disconnect', userId });
    }
  }

  private to(room: string): RoomEmitter {
    const io = this.io;
    if (!io) return NOWHERE;
    return {
      emit: (event, payload) => {
        // Socket.IO's typed emit can't follow a generic event name.
        (io.to(room).emit as (event: string, payload: unknown) => boolean)(event, payload);
      },
    };
  }
}

@Global()
@Module({ providers: [SocketHub], exports: [SocketHub] })
export class SocketHubModule {}
