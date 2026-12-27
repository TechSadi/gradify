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
import { DevicesService } from '../modules/integrity/devices.service';
import { IntegrityService } from '../modules/integrity/integrity.service';
import { LiveService } from '../modules/live/live.service';
import { SessionCommandsService } from '../modules/live/sessionCommands.service';
import { PrismaService } from '../prisma/prisma.service';
import { bindHandler, type HandlerDeps, type SocketHandler } from './handler';
import { attemptHandlers } from './handlers/attempt.handlers';
import { clockHandlers } from './handlers/clock.handlers';
import { integrityHandlers } from './handlers/integrity.handlers';
import { liveHandlers } from './handlers/live.handlers';
import { sessionHandlers } from './handlers/session.handlers';
import { Presence } from './presence';
import { RosterBatcher } from './rosterBatcher';
import { socketAuth, socketCap } from './socketAuth';
import { SocketRateLimiter } from './socketRateLimit';
import { SocketHub } from './socketHub';
import type { AppServer, AppSocket } from './types';

/** How long a shutdown waits for running handlers, well inside main.ts's hard stop. */
const DRAIN_TIMEOUT_MS = 3_000;
/** How long it then waits for the last packets to reach the clients. */
const FLUSH_TIMEOUT_MS = 1_000;

/**
 * The Socket.IO server (docs/ARCHITECTURE.md, Request flow: Socket.IO), on the same HTTP server
 * as the REST API. A provider, so main.ts and the integration tests get it alike.
 */
@Injectable()
export class RealtimeGateway implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('Realtime');
  private readonly limiter = new SocketRateLimiter();
  private readonly handlers: SocketHandler[];
  private readonly running = new Set<Promise<void>>();
  private io: AppServer | null = null;
  private closing = false;

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly prisma: PrismaService,
    private readonly tokens: TokensService,
    attempts: AttemptsService,
    live: LiveService,
    commands: SessionCommandsService,
    integrity: IntegrityService,
    private readonly devices: DevicesService,
    private readonly hub: SocketHub,
    private readonly presence: Presence,
    private readonly roster: RosterBatcher,
    @Inject(ENV) private readonly env: Pick<Env, 'APP_ORIGIN'>,
  ) {
    this.handlers = [
      ...attemptHandlers(attempts, devices),
      ...integrityHandlers(integrity),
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
    const deps: HandlerDeps = {
      limiter: this.limiter,
      logger: this.logger,
      accepts: () => !this.closing,
      track: (running) => {
        this.running.add(running);
        void running.finally(() => this.running.delete(running));
      },
    };
    io.on('connection', (socket) => {
      for (const handler of this.handlers) bindHandler(socket, handler, deps);
      this.trackPresence(socket);
      this.trackDevice(socket);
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

  /** Monitoring compares the student's open sockets (docs/ARCHITECTURE.md, Monitoring). */
  private trackDevice(socket: AppSocket): void {
    if (socket.data.kind !== 'student') return;
    this.hub.connected(socket);
    socket.on('disconnect', () => this.devices.disconnected(socket));
    this.devices.check(socket);
  }

  /**
   * Graceful shutdown (docs/ARCHITECTURE.md, Operations): tells every client, lets the handlers
   * already running finish, broadcast and ack, then closes. Prisma disconnects after this.
   */
  async beforeApplicationShutdown(): Promise<void> {
    const io = this.io;
    if (!io) return;
    this.closing = true;
    // Clients show "Reconnecting…" and reconnect to the next instance (docs/SOCKET-EVENTS.md).
    io.emit('server:restarting', {});
    await settledWithin([...this.running, this.devices.stop()], DRAIN_TIMEOUT_MS);
    this.io = null;
    this.hub.detach();
    // io.close() drops packets still waiting to be sent, such as the last acks: closing each
    // connection first sends them. The clients see "transport close", so they reconnect.
    const connections = [...io.of('/').sockets.values()].map(({ conn }) => conn);
    await settledWithin(
      connections.map(
        (conn) =>
          new Promise<void>((resolve) => {
            conn.once('close', () => resolve());
            conn.close();
          }),
      ),
      FLUSH_TIMEOUT_MS,
    );
    // Also closes the HTTP server; Nest closing it again afterwards is harmless.
    await new Promise<void>((resolve) => {
      void io.close(() => resolve());
    });
  }
}

/** Waits until every promise has settled, at most `timeoutMs`. */
async function settledWithin(promises: Promise<void>[], timeoutMs: number): Promise<void> {
  if (promises.length === 0) return;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  await Promise.race([Promise.allSettled(promises), timeout]);
  clearTimeout(timer);
}
