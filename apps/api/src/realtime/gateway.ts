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
import { PrismaService } from '../prisma/prisma.service';
import { bindHandler, type SocketHandler } from './handler';
import { attemptHandlers } from './handlers/attempt.handlers';
import { clockHandlers } from './handlers/clock.handlers';
import { socketAuth, socketCap } from './socketAuth';
import { SocketRateLimiter } from './socketRateLimit';
import { SocketHub } from './socketHub';
import type { AppServer } from './types';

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
    private readonly hub: SocketHub,
    @Inject(ENV) private readonly env: Pick<Env, 'APP_ORIGIN'>,
  ) {
    this.handlers = [...attemptHandlers(attempts), ...clockHandlers()];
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
      // TODO(live step): presence and batched roster:update on connect and disconnect.
      // TODO(rejoin step): disconnect the old device's sockets with participant:replaced.
    });
    this.io = io;
    this.hub.attach(io);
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
