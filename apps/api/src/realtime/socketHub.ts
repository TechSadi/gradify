import type { ServerEventName, ServerEventPayloads } from '@gradify/shared';
import { Global, Injectable, Module } from '@nestjs/common';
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
  private io: AppServer | null = null;

  attach(io: AppServer): void {
    this.io = io;
  }

  detach(): void {
    this.io = null;
  }

  /** Every socket of one student (the room joined on connect, socketAuth.ts). */
  toParticipant(participantId: string): RoomEmitter {
    return this.to(`participant:${participantId}`);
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
