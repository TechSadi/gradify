import { MAX_SOCKET_PAYLOAD_BYTES } from '@gradify/shared';
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Server } from 'socket.io';
import { ENV, type Env } from '../config/env';
import { AttemptsService } from '../modules/attempts/attempts.service';
import { TokensService } from '../modules/auth/tokens';
import { LiveService } from '../modules/live/live.service';
import { SessionCommandsService } from '../modules/live/sessionCommands.service';
import { PrismaService } from '../prisma/prisma.service';
import { bindHandler, type SocketHandler } from './handler';
import { attemptHandlers } from './handlers/attempt.handlers';
import { clockHandlers } from './handlers/clock.handlers';
import { liveHandlers } from './handlers/live.handlers';
import { sessionHandlers } from './handlers/session.handlers';
import { Presence } from './presence';
import { RosterBatcher } from './rosterBatcher';
import { socketAuth, socketCap } from './socketAuth';
import { SocketRateLimiter } from './socketRateLimit';
import { SocketHub } from './socketHub';
import type { AppServer, AppSocket } from './types';

/**
 * The Socket.IO server (docs/ARCHITECTURE.md, Request flow: Socket.IO), on the same HTTP server
 * as the REST API. A provider, so main.ts and the integration tests get it alike.
 */
@Injectable()
export class RealtimeGateway implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('Realtime');
  private readonly limiter = new SocketRateLimiter();
  private readonly handlers: SocketHandler[];
  private io: AppServer | null = null;

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly prisma: PrismaService,
    private readonly tokens: TokensService,
    attempts: AttemptsService,
    live: LiveService,
    commands: SessionCommandsService,
    private readonly hub: SocketHub,
    private readonly presence: Presence,
    private readonly roster: RosterBatcher,
    @Inject(ENV) private readonly env: Pick<Env, 'APP_ORIGIN'>,
  ) {
    this.handlers = [
      ...attemptHandlers(attempts),
      ...clockHandlers(),
      ...liveHandlers(live),
      ...sessionHandlers(commands),
    ];
  }

  /** The client events with a handler, for the authorization matrix test. */
  get events(): string[] {
    return this.handlers.map(({ event }) => event);
  }

  /** The server, once the application has started. */
  get server(): AppServer | null {
    return this.io;
  }

  onApplicationBootstrap(): void {
    const httpServer: unknown = this.adapterHost.httpAdapter.getHttpServer();
    const io: AppServer = new Server(httpServer as ConstructorParameters<typeof Server>[0], {
      // The token in the handshake is the only credential (no cookie), so no credentials mode.
      cors: { origin: [this.env.APP_ORIGIN] },
      maxHttpBufferSize: MAX_SOCKET_PAYLOAD_BYTES,
      perMessageDeflate: false,
      serveClient: false,
    });
    io.use(socketAuth({ prisma: this.prisma, tokens: this.tokens, logger: this.logger }));
    io.use(socketCap());
    io.on('connection', (socket) => {
      const deps = { limiter: this.limiter, logger: this.logger };
      for (const handler of this.handlers) bindHandler(socket, handler, deps);
      this.trackPresence(socket);
      // TODO(rejoin step): disconnect the old device's sockets with participant:replaced.
    });
    this.io = io;
    this.hub.attach(io);
  }

  /**
   * A student socket counts towards their presence. Connecting also queues their row, so the
   * teacher sees it and the student's lobby gets a lobby:count soon after.
   */
  private trackPresence(socket: AppSocket): void {
    const identity = socket.data;
    if (identity.kind !== 'student') return;
    this.presence.connect(identity, socket.id);
    this.roster.queue(identity.sessionId, identity.participantId);
    socket.on('disconnect', () => this.presence.disconnect(socket.id));
  }

  async beforeApplicationShutdown(): Promise<void> {
    const io = this.io;
    this.io = null;
    this.hub.detach();
    if (!io) return;
    // Clients show "Reconnecting…" and reconnect to the next instance (docs/SOCKET-EVENTS.md).
    io.emit('server:restarting', {});
    // Also closes the HTTP server; Nest closing it again afterwards is harmless.
    await new Promise<void>((resolve) => {
      void io.close(() => resolve());
    });
  }
}
