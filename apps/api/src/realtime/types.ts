import type { ClientToServerEvents, ServerToClientEvents } from '@gradify/shared';
import type { Server, Socket } from 'socket.io';

/** Who a socket belongs to, set by the handshake (socketAuth.ts) from the token only. */
export type SocketIdentity =
  | { kind: 'teacher'; userId: string }
  | { kind: 'student'; participantId: string; sessionId: string };

export type IdentityKind = SocketIdentity['kind'];

// No events between server instances: one instance in v1 (docs/ARCHITECTURE.md).
type InterServerEvents = Record<string, never>;

export type AppServer = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketIdentity
>;
export type AppSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketIdentity
>;
