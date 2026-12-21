import { LOBBY_COUNT_INTERVAL_MS, ROSTER_BATCH_MS } from '@gradify/shared';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import { reportError } from '../lib/sentry';
import { type LiveRoster, LiveService } from '../modules/live/live.service';
import { Presence } from './presence';
import { SocketHub } from './socketHub';

/** Options, a provider so tests can change the timings. */
export const ROSTER_OPTIONS = Symbol('ROSTER_OPTIONS');
export interface RosterOptions {
  /** roster:update at most once per this. */
  batchMs?: number;
  /** lobby:count at most once per this. */
  lobbyIntervalMs?: number;
  /** After a quiet time, how long a first change waits for others to join it. */
  coalesceMs?: number;
  /** After the roster couldn't be loaded, how long its changes wait to be tried again. */
  retryMs?: number;
}

const DEFAULT_COALESCE_MS = 50;
/** Well above ROSTER_BATCH_MS, so a database that is down isn't asked every second. */
export const ROSTER_RETRY_MS = 5_000;

interface Batch {
  /** Participants whose row changed since the last flush. */
  pending: Set<string>;
  flushTimer: NodeJS.Timeout | null;
  /** The flush timer waits after a failed load; a new change replaces it with an earlier one. */
  retrying: boolean;
  flushing: boolean;
  lastFlushAt: number;
  lobbyAt: number;
  /** The count for the trailing lobby:count, while one is due. */
  lobbyWaiting: number;
  lobbyTimer: NodeJS.Timeout | null;
  /** Drops the batch once the session has been quiet for both intervals. */
  forgetTimer: NodeJS.Timeout | null;
}

/**
 * Batched roster messages (docs/SOCKET-EVENTS.md, Events: live classroom). Anything that changes
 * a student's row queues it here; per session, one `roster:update` with only the changed rows
 * goes to the watching teacher at most once a second, and while a live session is in the lobby
 * a `lobby:count` goes to its students at most once every 2 s. A session's timers go once it is
 * quiet, so nothing runs when no one is there. When the roster can't be loaded its changes are
 * kept and tried again after `retryMs`, or with the session's next change.
 */
@Injectable()
export class RosterBatcher implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('RosterBatcher');
  private readonly batches = new Map<string, Batch>();
  private readonly batchMs: number;
  private readonly lobbyIntervalMs: number;
  private readonly coalesceMs: number;
  private readonly retryMs: number;
  private unsubscribe: (() => void) | null = null;
  private stopped = false;

  constructor(
    private readonly live: LiveService,
    private readonly hub: SocketHub,
    private readonly presence: Presence,
    @Optional() @Inject(ROSTER_OPTIONS) options: RosterOptions = {},
  ) {
    this.batchMs = options.batchMs ?? ROSTER_BATCH_MS;
    this.lobbyIntervalMs = options.lobbyIntervalMs ?? LOBBY_COUNT_INTERVAL_MS;
    this.coalesceMs = options.coalesceMs ?? DEFAULT_COALESCE_MS;
    this.retryMs = options.retryMs ?? ROSTER_RETRY_MS;
  }

  /** A student connecting or dropping changes their row. */
  onModuleInit(): void {
    this.unsubscribe = this.presence.onChange((sessionId, participantId) =>
      this.queue(sessionId, participantId),
    );
  }

  onApplicationShutdown(): void {
    this.stop();
  }

  /** The participant's row changed: it goes out with the session's next roster:update. */
  queue(sessionId: string, participantId: string): void {
    if (this.stopped) return;
    let batch = this.batches.get(sessionId);
    if (!batch) {
      batch = {
        pending: new Set(),
        flushTimer: null,
        retrying: false,
        flushing: false,
        lastFlushAt: -Infinity,
        lobbyAt: -Infinity,
        lobbyWaiting: 0,
        lobbyTimer: null,
        forgetTimer: null,
      };
      this.batches.set(sessionId, batch);
    }
    batch.pending.add(participantId);
    this.arm(sessionId, batch);
  }

  /** Sessions with a batch, for tests. */
  trackedSessions(): number {
    return this.batches.size;
  }

  /** Clears every timer; queued changes are dropped. */
  stop(): void {
    this.stopped = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    for (const batch of this.batches.values()) {
      for (const timer of [batch.flushTimer, batch.lobbyTimer, batch.forgetTimer]) {
        if (timer) clearTimeout(timer);
      }
    }
    this.batches.clear();
  }

  private arm(sessionId: string, batch: Batch): void {
    if (batch.flushing || this.stopped) return;
    if (batch.flushTimer) {
      if (!batch.retrying) return;
      clearTimeout(batch.flushTimer);
    }
    const sinceLast = Date.now() - batch.lastFlushAt;
    const delay =
      sinceLast >= this.batchMs ? this.coalesceMs : Math.max(this.batchMs - sinceLast, 0);
    this.flushIn(sessionId, batch, delay, false);
  }

  private flushIn(sessionId: string, batch: Batch, delay: number, retrying: boolean): void {
    this.clearForget(batch);
    batch.retrying = retrying;
    batch.flushTimer = this.timer(() => {
      batch.flushTimer = null;
      batch.retrying = false;
      void this.flush(sessionId, batch);
    }, delay);
  }

  private async flush(sessionId: string, batch: Batch): Promise<void> {
    if (this.stopped) return;
    batch.flushing = true;
    batch.lastFlushAt = Date.now();
    const changed = batch.pending;
    batch.pending = new Set();
    let roster: LiveRoster | null;
    try {
      roster = await this.live.loadRoster(sessionId);
    } catch (error) {
      this.failed(error, sessionId, 'Loading the roster failed');
      batch.flushing = false;
      if (this.stopped) return;
      // Nothing was sent: the changes stay, joined by the ones that arrived meanwhile.
      for (const participantId of changed) batch.pending.add(participantId);
      this.flushIn(sessionId, batch, this.retryMs, true);
      return;
    }
    try {
      if (roster && !this.stopped) this.send(sessionId, batch, roster, changed);
    } catch (error) {
      // Not tried again: sending needs no database, so it would only fail the same way.
      this.failed(error, sessionId, 'Sending the roster failed');
    }
    batch.flushing = false;
    if (batch.pending.size > 0) this.arm(sessionId, batch);
    else this.forgetWhenQuiet(sessionId, batch);
  }

  private send(sessionId: string, batch: Batch, roster: LiveRoster, changed: Set<string>): void {
    const rows = roster.rows.filter(({ participantId }) => changed.has(participantId));
    this.hub
      .toSessionTeachers(sessionId)
      .emit('roster:update', { sessionId, counts: roster.counts, rows });
    if (roster.mode === 'live' && roster.state === 'lobby') {
      this.lobbyCount(sessionId, batch, roster.counts.waiting);
    } else {
      this.clearLobby(batch);
    }
  }

  private failed(error: unknown, sessionId: string, message: string): void {
    this.logger.error({ err: error, sessionId }, message);
    reportError(error, { method: 'socket', route: 'roster:update' });
  }

  /** Now if the last one went 2 s ago or more, else once those 2 s are up, with the latest count. */
  private lobbyCount(sessionId: string, batch: Batch, waiting: number): void {
    batch.lobbyWaiting = waiting;
    if (batch.lobbyTimer) return;
    const sinceLast = Date.now() - batch.lobbyAt;
    if (sinceLast >= this.lobbyIntervalMs) {
      this.sendLobbyCount(sessionId, batch);
      return;
    }
    batch.lobbyTimer = this.timer(() => {
      batch.lobbyTimer = null;
      this.sendLobbyCount(sessionId, batch);
      this.forgetWhenQuiet(sessionId, batch);
    }, this.lobbyIntervalMs - sinceLast);
  }

  private sendLobbyCount(sessionId: string, batch: Batch): void {
    batch.lobbyAt = Date.now();
    this.hub
      .toSessionStudents(sessionId)
      .emit('lobby:count', { sessionId, waiting: batch.lobbyWaiting });
  }

  private clearLobby(batch: Batch): void {
    if (!batch.lobbyTimer) return;
    clearTimeout(batch.lobbyTimer);
    batch.lobbyTimer = null;
  }

  /**
   * Once nothing is due, the batch stays for both intervals (so the limits still hold), then
   * goes.
   */
  private forgetWhenQuiet(sessionId: string, batch: Batch): void {
    if (this.stopped || batch.pending.size > 0 || batch.flushTimer || batch.flushing) return;
    if (batch.lobbyTimer) return;
    this.clearForget(batch);
    batch.forgetTimer = this.timer(
      () => {
        batch.forgetTimer = null;
        const idle =
          batch.pending.size === 0 && !batch.flushTimer && !batch.flushing && !batch.lobbyTimer;
        if (idle && this.batches.get(sessionId) === batch) this.batches.delete(sessionId);
      },
      Math.max(this.batchMs, this.lobbyIntervalMs),
    );
  }

  private clearForget(batch: Batch): void {
    if (!batch.forgetTimer) return;
    clearTimeout(batch.forgetTimer);
    batch.forgetTimer = null;
  }

  private timer(run: () => void, delay: number): NodeJS.Timeout {
    const timer = setTimeout(run, delay);
    // Timers never keep the process (or Jest) alive.
    timer.unref();
    return timer;
  }
}
