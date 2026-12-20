import { PRESENCE_GRACE_MS, PRESENCE_PERSIST_MS } from '@gradify/shared';
import { Inject, Injectable, Logger, type OnApplicationShutdown, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Options, a provider so integration tests can shorten the grace. */
export const PRESENCE_OPTIONS = Symbol('PRESENCE_OPTIONS');
export interface PresenceOptions {
  /** How long a participant with no socket still counts as connected. */
  graceMs?: number;
  /** How often connected participants' lastSeenAt is written. */
  persistMs?: number;
}

/** Who a student socket belongs to (the handshake's identity). */
export interface PresenceIdentity {
  participantId: string;
  sessionId: string;
}

/** Called when a participant becomes connected or disconnected. */
export type PresenceListener = (sessionId: string, participantId: string) => void;

interface Entry {
  sessionId: string;
  sockets: Set<string>;
  /** Epoch ms: now while a socket is open, else when the last one closed. */
  lastSeenAt: number;
  /** Runs while the participant has no socket; at its end they are disconnected. */
  grace: NodeJS.Timeout | null;
}

/**
 * Which students are here (docs/ARCHITECTURE.md, Live classroom), in memory: one process in v1.
 * A participant counts as connected while a socket is open and for 10 s after the last one
 * closes, so a page reload or a short network drop doesn't flash "Disconnected". After a restart
 * it fills up again as clients reconnect. `participants.lastSeenAt` is written every 30 s, and
 * the interval runs only while someone is connected: no idle polling.
 */
@Injectable()
export class Presence implements OnApplicationShutdown {
  private readonly logger = new Logger('Presence');
  private readonly entries = new Map<string, Entry>();
  private readonly participantOfSocket = new Map<string, string>();
  private readonly listeners = new Set<PresenceListener>();
  private readonly graceMs: number;
  private readonly persistMs: number;
  private persister: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(PRESENCE_OPTIONS) options: PresenceOptions = {},
  ) {
    this.graceMs = options.graceMs ?? PRESENCE_GRACE_MS;
    this.persistMs = options.persistMs ?? PRESENCE_PERSIST_MS;
  }

  /** Listens for participants becoming connected or disconnected. Returns the unsubscribe. */
  onChange(listener: PresenceListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A student socket connected. */
  connect(identity: PresenceIdentity, socketId: string): void {
    if (this.stopped) return;
    const { participantId, sessionId } = identity;
    let entry = this.entries.get(participantId);
    const wasConnected = entry !== undefined;
    if (!entry) {
      entry = { sessionId, sockets: new Set(), lastSeenAt: Date.now(), grace: null };
      this.entries.set(participantId, entry);
    }
    this.cancelGrace(entry);
    entry.sockets.add(socketId);
    entry.lastSeenAt = Date.now();
    this.participantOfSocket.set(socketId, participantId);
    this.startPersister();
    if (!wasConnected) this.emit(sessionId, participantId);
  }

  /** A socket closed; the participant's last one starts the grace. */
  disconnect(socketId: string): void {
    const participantId = this.participantOfSocket.get(socketId);
    if (participantId === undefined) return;
    this.participantOfSocket.delete(socketId);
    const entry = this.entries.get(participantId);
    if (!entry) return;
    entry.sockets.delete(socketId);
    if (entry.sockets.size > 0) return;
    entry.lastSeenAt = Date.now();
    this.startGrace(participantId, entry);
    this.stopPersisterIfIdle();
  }

  /**
   * A student joined (or joined again) over REST, before their socket connects: they count as
   * connected for the grace, so their row doesn't appear as "Disconnected" first.
   */
  seen(identity: PresenceIdentity): void {
    if (this.stopped) return;
    const { participantId, sessionId } = identity;
    const entry = this.entries.get(participantId);
    if (entry) {
      if (entry.sockets.size > 0) return;
      entry.lastSeenAt = Date.now();
      this.startGrace(participantId, entry);
      return;
    }
    const created: Entry = { sessionId, sockets: new Set(), lastSeenAt: Date.now(), grace: null };
    this.entries.set(participantId, created);
    this.startGrace(participantId, created);
  }

  /** A socket is open, or the last one closed less than the grace ago. */
  isConnected(participantId: string): boolean {
    return this.entries.has(participantId);
  }

  /** Whether the lastSeenAt interval is running. */
  isPersisting(): boolean {
    return this.persister !== null;
  }

  onApplicationShutdown(): void {
    this.stop();
  }

  /** Clears every timer; nothing is tracked after this. */
  stop(): void {
    this.stopped = true;
    for (const entry of this.entries.values()) this.cancelGrace(entry);
    this.entries.clear();
    this.participantOfSocket.clear();
    if (this.persister) clearInterval(this.persister);
    this.persister = null;
  }

  private startGrace(participantId: string, entry: Entry): void {
    this.cancelGrace(entry);
    entry.grace = setTimeout(() => {
      entry.grace = null;
      if (this.entries.get(participantId) !== entry || entry.sockets.size > 0) return;
      this.entries.delete(participantId);
      void this.save([participantId], entry.lastSeenAt);
      this.emit(entry.sessionId, participantId);
    }, this.graceMs);
    // Timers never keep the process (or Jest) alive.
    entry.grace.unref();
  }

  private cancelGrace(entry: Entry): void {
    if (!entry.grace) return;
    clearTimeout(entry.grace);
    entry.grace = null;
  }

  private startPersister(): void {
    if (this.persister || this.stopped) return;
    this.persister = setInterval(() => void this.persistConnected(), this.persistMs);
    this.persister.unref();
  }

  private stopPersisterIfIdle(): void {
    if (!this.persister) return;
    for (const entry of this.entries.values()) if (entry.sockets.size > 0) return;
    clearInterval(this.persister);
    this.persister = null;
  }

  private persistConnected(): Promise<void> {
    const ids: string[] = [];
    for (const [participantId, entry] of this.entries) {
      if (entry.sockets.size > 0) ids.push(participantId);
    }
    return this.save(ids, Date.now());
  }

  /** One UPDATE for many participants. Never throws: the next save tries again. */
  private async save(participantIds: string[], at: number): Promise<void> {
    if (participantIds.length === 0) return;
    try {
      await this.prisma.participant.updateMany({
        where: { id: { in: participantIds } },
        data: { lastSeenAt: new Date(at) },
      });
    } catch (error) {
      this.logger.error({ err: error }, 'Saving lastSeenAt failed');
    }
  }

  private emit(sessionId: string, participantId: string): void {
    for (const listener of this.listeners) {
      try {
        listener(sessionId, participantId);
      } catch (error) {
        this.logger.error({ err: error, sessionId }, 'A presence listener failed');
      }
    }
  }
}
