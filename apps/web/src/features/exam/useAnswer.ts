'use client';

import {
  ANSWER_SAVE_RATE_LIMIT,
  type AnswerResponse,
  answerResponseSchema,
  AUTOSAVE_DEBOUNCE_MS,
  CLIENT_EVENTS,
  type ClientEventAckData,
  type ErrorCode,
  MAX_TIME_SPENT_MS,
  type StudentAttempt,
} from '@gradify/shared';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import type { AppSocket } from '@/lib/socket';
import type { Answers } from './answers';
import { clearQueue, putAnswer, type QueuedAnswer, removeAnswer } from './offlineQueue';
import type { SaveState } from './SaveStatus';
import { markDropped, PENDING_KEY, readJson, SEQ_KEY, writeJson } from './storage';
import { runAtServerTime, type ServerClock, serverClock } from './useServerClock';

// Autosave (docs/ARCHITECTURE.md, Autosave; docs/SOCKET-EVENTS.md, answer:save). Every change
// shows at once and waits until the server acknowledges it, in two places: sessionStorage, written
// at once, so a refresh right after a tap keeps it; and the IndexedDB queue (offlineQueue.ts), so
// a closed tab or browser does too.

/** Replaying waiting answers is paced at 10 per second (SOCKET-EVENTS, Rate limits). */
const REPLAY_GAP_MS = 100;
const MAX_SAVES_PER_SEC = 10;
/** Added to the server's rate limit window: saves can arrive closer together than they were sent. */
const RATE_WINDOW_MARGIN_MS = 250;
/** A save or watch that was refused for now, or whose ack was lost, is sent again after this. */
const RETRY_MS = 2_000;
const RETRY_CODES: readonly ErrorCode[] = ['RATE_LIMITED', 'INTERNAL_ERROR'];
/** The attempt is finalized: input locks, and answers still waiting will never be saved. */
const FINAL_CODES: readonly ErrorCode[] = ['DEADLINE_PASSED', 'ATTEMPT_SUBMITTED'];
/** How long after the deadline submit still waits for the waiting answers (ARCHITECTURE, Submit). */
export const FLUSH_TIMEOUT_MS = 3_000;
/** The longest settle() waits: a monitoring event must not be held up for long. */
export const SETTLE_TIMEOUT_MS = 3_000;

/** What attempt:watch says on each (re)connect. */
export type WatchData = ClientEventAckData['attempt:watch'];

/** What useSubmit asks before a submit that only the timer asked for. */
export interface ClockSync {
  /** attempt:watch was answered on this connection, so no pause or resume was missed. */
  isInSync(): boolean;
  /** Resolves once it is, after the page heard what the watch said. */
  whenInSync(): Promise<void>;
  /** Asks again: the connection may be dead, or the last answer may be old. */
  recheck(): void;
}

interface Pending {
  response: AnswerResponse;
  clientSeq: number;
  /** Found in the queue, not changed in this tab: another tab's newer save beats it. */
  restored?: boolean;
}

/** One answer:save on its way. */
interface Flight {
  clientSeq: number;
}

export interface AutosaveSnapshot {
  answers: Answers;
  status: SaveState;
  /** No changes for now: time is up, the exam was submitted, or the session is paused. */
  locked: boolean;
}

interface AutosaveEvents {
  /** A save refused for good, with the API's message (safe to show). */
  onError(message: string): void;
}

function readPending(attemptId: string): Record<string, Pending> {
  const stored = readJson(PENDING_KEY(attemptId));
  if (!stored || typeof stored !== 'object') return {};
  const pending: Record<string, Pending> = {};
  for (const [questionId, value] of Object.entries(stored)) {
    const entry = value as Partial<Pending> | null;
    const response = answerResponseSchema.safeParse(entry?.response);
    if (response.success && Number.isInteger(entry?.clientSeq) && (entry?.clientSeq ?? 0) > 0) {
      pending[questionId] = {
        response: response.data,
        clientSeq: entry!.clientSeq!,
        ...(entry?.restored === true ? { restored: true } : {}),
      };
    }
  }
  return pending;
}

/** Keeps the tab's saves under the server's rate limit, so none is refused for it. */
class Pacer {
  /** When the latest saves were sent, oldest first. Monotonic: the device clock may jump. */
  private times: number[] = [];

  /** How long until one more save may go; 0 for now. */
  waitMs(isReplay: boolean): number {
    const now = performance.now();
    const { max, windowMs } = ANSWER_SAVE_RATE_LIMIT;
    const until = (count: number, ms: number) => (this.times.at(-count) ?? -Infinity) + ms;
    const next = Math.max(
      until(max, windowMs + RATE_WINDOW_MARGIN_MS),
      until(MAX_SAVES_PER_SEC, 1_000),
      isReplay ? until(1, REPLAY_GAP_MS) : -Infinity,
    );
    return Math.max(0, Math.ceil(next - now));
  }

  sent() {
    this.times = [...this.times, performance.now()].slice(-ANSWER_SAVE_RATE_LIMIT.max);
  }
}

/** The answers of one attempt and their way to the server. */
class Autosave {
  private readonly pending: Record<string, Pending>;
  private seq: number;
  /** Changes and retries that become due later, by question. */
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Questions to send as soon as the pacer allows. */
  private readonly due = new Map<string, 'now' | 'replay'>();
  private pumpTimer: ReturnType<typeof setTimeout> | undefined;
  private watchTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly pacer = new Pacer();
  /** The latest unanswered send of each question. */
  private readonly flights = new Map<string, Flight>();
  private readonly listeners = new Set<() => void>();
  private socket: AppSocket | null = null;
  /** attempt:watch was answered on this connection. Until then no answer is sent. */
  private watched = false;
  /** attempt:watch succeeded on this connection: a pause or a resume would be known. */
  private inSync = false;
  private readonly syncWaiters = new Set<() => void>();
  /** Counts connections, so a late answer to an earlier attempt:watch is ignored. */
  private connection = 0;
  /** Connected at least once: from then on a drop shows as offline. */
  private wasConnected = false;
  /** The server said it is restarting: a drop is expected and not shown as offline. */
  private restarting = false;
  /** An ack went missing: offline until the next ack or (re)connect. */
  private ackLost = false;
  /** Refused for good, or the page moves on: nothing more is sent. */
  private stopped = false;
  private left = false;
  private locked = false;
  /**
   * The teacher paused the session: nothing is sent or taken, and the waiting answers stay
   * waiting until the resume replays them.
   */
  private paused = false;
  private deadlineAt: number | null = null;
  private answers: Record<string, AnswerResponse | undefined>;
  private snapshot: AutosaveSnapshot;
  /** Time on each question since its last save. */
  private readonly spent = new Map<string, number>();
  private current: { questionId: string; since: number } | null = null;
  /** flush() calls waiting for every answer to be acknowledged. */
  private readonly drained = new Set<() => void>();
  /** settle() calls waiting, resolved early once isSettled(). */
  private readonly settling = new Set<() => void>();
  /** Server time from which flush() waits at least FLUSH_TIMEOUT_MS: its call, or a resume. */
  private flushFrom = 0;
  private stopGiveUp: (() => void) | undefined;
  /** Told when the server says the attempt is already finalized: time to show the result. */
  private finalizedListener: (() => void) | undefined;
  /** Told when a save is refused because the session is paused. */
  private pausedListener: (() => void) | undefined;
  /** Told what attempt:watch says, on each (re)connect. */
  private watchListener: ((data: WatchData) => void) | undefined;

  constructor(
    private readonly attemptId: string,
    serverAnswers: StudentAttempt['answers'],
    queued: Record<string, QueuedAnswer>,
    private readonly clock: ServerClock,
    private readonly events: AutosaveEvents,
  ) {
    this.answers = Object.fromEntries(
      Object.entries(serverAnswers).map(([id, { response }]) => [id, response]),
    );
    // This tab's copy and the queue's: the higher clientSeq wins. It also wins over an older
    // copy on the server (a change made just before a refresh or a closed tab).
    this.pending = readPending(attemptId);
    const local = [...Object.values(this.pending), ...Object.values(queued)];
    for (const [questionId, { response, clientSeq }] of Object.entries(queued)) {
      const own = this.pending[questionId];
      if (!own || clientSeq > own.clientSeq) {
        this.pending[questionId] = { response, clientSeq, restored: true };
      }
    }
    for (const [questionId, entry] of Object.entries(this.pending)) {
      const saved = serverAnswers[questionId];
      const inQueue = queued[questionId];
      if (saved && saved.clientSeq >= entry.clientSeq) {
        delete this.pending[questionId];
        if (inQueue) void removeAnswer(attemptId, questionId, inQueue);
        continue;
      }
      this.answers[questionId] = entry.response;
      if (inQueue?.clientSeq !== entry.clientSeq) this.enqueue(questionId, entry);
    }
    this.persist();
    const storedSeq = readJson(SEQ_KEY(attemptId));
    this.seq = Math.max(
      typeof storedSeq === 'number' ? storedSeq : 0,
      ...Object.values(serverAnswers).map(({ clientSeq }) => clientSeq),
      ...local.map(({ clientSeq }) => clientSeq),
    );
    this.snapshot = this.build();
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = () => this.snapshot;

  /** Uses this socket until the returned cleanup runs. */
  attach(socket: AppSocket | null): () => void {
    this.socket = socket;
    this.armGiveUp();
    const onConnect = () => this.onConnect();
    const onDisconnect = () => this.onDisconnect();
    socket?.socket.on('connect', onConnect);
    socket?.socket.on('disconnect', onDisconnect);
    if (socket?.socket.connected) this.onConnect();
    else this.changed();
    return () => {
      socket?.socket.off('connect', onConnect);
      socket?.socket.off('disconnect', onDisconnect);
      this.onDisconnect();
      this.clearTimers();
      this.stopGiveUp?.();
      if (this.socket === socket) this.socket = null;
    };
  }

  /** The question on screen, for `timeSpentMs`. */
  show(questionId: string | undefined) {
    const now = Date.now();
    if (this.current) this.addSpent(this.current.questionId, now - this.current.since);
    this.current = questionId ? { questionId, since: now } : null;
  }

  readonly save = (questionId: string, response: AnswerResponse) => {
    if (this.locked || this.paused) return;
    this.answers = { ...this.answers, [questionId]: response };
    this.setPending(questionId, { response, clientSeq: this.nextSeq() });
    this.schedule(questionId, AUTOSAVE_DEBOUNCE_MS, 'now');
    this.changed();
  };

  /** Time is up or the student submitted: send what is waiting now, then take no more changes. */
  readonly freeze = () => {
    if (this.locked) return;
    this.locked = true;
    this.replay();
    this.changed();
  };

  /** The submit was called off (paused, or time is left after all): takes changes again. */
  readonly unfreeze = () => {
    if (this.stopped || !this.locked) return;
    this.locked = false;
    this.resolveFlush();
    this.changed();
  };

  /** Whether this device knows the server's clock, for useSubmit. */
  readonly sync: ClockSync = {
    isInSync: () => this.inSync,
    whenInSync: () =>
      this.inSync
        ? Promise.resolve()
        : new Promise((resolve) => void this.syncWaiters.add(resolve)),
    recheck: () => {
      this.inSync = false;
      if (this.socket?.socket.connected) this.watch();
    },
  };

  /**
   * Freezes, then resolves once every waiting answer is acknowledged or the server refuses for
   * good. While time is left it waits as long as that takes: a submit without them would lose
   * them. It gives up FLUSH_TIMEOUT_MS after the deadline by the server's clock, when they can't
   * be saved any more. Never rejects: submit goes ahead with what the server has.
   */
  readonly flush = (): Promise<void> => {
    this.freeze();
    if (this.isDrained()) return Promise.resolve();
    if (this.drained.size === 0) this.flushFrom = this.clock.now();
    return new Promise((resolve) => {
      this.drained.add(resolve);
      this.armGiveUp();
    });
  };

  /**
   * Sends the waiting answers now, without locking the input, and waits until they are saved, at
   * most SETTLE_TIMEOUT_MS: a monitoring event may submit the exam. After a (re)connect it also
   * waits for attempt:watch. Resolves with false when the exam is paused or over: not now.
   */
  readonly settle = async (): Promise<boolean> => {
    if (!this.isSettled()) {
      if (this.isWaiting()) this.replay();
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          this.settling.delete(done);
          resolve();
        };
        const timer = setTimeout(done, SETTLE_TIMEOUT_MS);
        this.settling.add(done);
      });
    }
    return !this.stopped && !this.paused;
  };

  /**
   * The page moves on to the result, or this device was replaced: what still waits is lost.
   * Forgets it everywhere and stops. A flush() still waiting never resolves: nothing is left to
   * submit from here. `own`: a tab that was replaced forgets only its own answers, because the one
   * that carries on may share this browser's queue (Strict). It isn't marked as dropped either: that
   * note is about time running out, and a reload of the tab can take the exam back.
   */
  readonly leave = (scope: 'attempt' | 'own' = 'attempt') => {
    if (this.left) return;
    this.left = true;
    if (scope === 'attempt' && this.isWaiting()) markDropped(this.attemptId);
    for (const [questionId, entry] of Object.entries(this.pending)) {
      delete this.pending[questionId];
      if (scope === 'own') void removeAnswer(this.attemptId, questionId, entry);
    }
    this.persist();
    if (scope === 'attempt') void clearQueue(this.attemptId);
    this.drained.clear();
    this.stopGiveUp?.();
    this.stop();
  };

  /** Who to tell when the server says the attempt is finalized. */
  setOnFinalized(listener: (() => void) | undefined) {
    this.finalizedListener = listener;
  }

  /** Who to tell about a save refused with SESSION_PAUSED, and about each attempt:watch. */
  setSessionListeners(
    onPaused: (() => void) | undefined,
    onWatch: ((data: WatchData) => void) | undefined,
  ) {
    this.pausedListener = onPaused;
    this.watchListener = onWatch;
  }

  setRestarting(restarting: boolean) {
    this.restarting = restarting;
    this.changed();
  }

  /** The server's deadline. A resume moves it, and with it when flush() gives up. */
  setDeadline(deadlineAt: number | null) {
    if (deadlineAt === this.deadlineAt) return;
    this.deadlineAt = deadlineAt;
    this.armGiveUp();
  }

  /** Paused: hold everything. Resumed: send what is waiting, 10 per second. */
  setPaused(paused: boolean) {
    if (paused === this.paused) return;
    this.paused = paused;
    if (paused) {
      this.clearTimers();
    } else {
      // The clock stood still: a waiting flush gets its full time again.
      this.flushFrom = this.clock.now();
      this.replay();
    }
    this.armGiveUp();
    this.changed();
  }

  private isWaiting() {
    return Object.keys(this.pending).length > 0;
  }

  private isDrained() {
    return this.stopped || !this.isWaiting();
  }

  private isSettled() {
    return this.stopped || this.paused || (this.watched && !this.isWaiting());
  }

  private resolveFlush() {
    this.stopGiveUp?.();
    for (const done of [...this.drained]) done();
    this.drained.clear();
  }

  /** Times the moment flush() stops waiting. Not while paused, nor without a deadline. */
  private armGiveUp() {
    this.stopGiveUp?.();
    if (this.drained.size === 0 || this.paused || this.deadlineAt === null) return;
    this.stopGiveUp = runAtServerTime(
      Math.max(this.deadlineAt, this.flushFrom) + FLUSH_TIMEOUT_MS,
      () => this.resolveFlush(),
      this.clock,
    );
  }

  private onConnect() {
    this.connection += 1;
    this.wasConnected = true;
    this.ackLost = false;
    this.watched = false;
    this.inSync = false;
    // Acks of the last connection never come.
    this.flights.clear();
    this.changed();
    this.watch();
  }

  private onDisconnect() {
    this.connection += 1;
    this.watched = false;
    this.inSync = false;
    clearTimeout(this.watchTimer);
    clearTimeout(this.pumpTimer);
    this.changed();
  }

  /** Resyncs the clock and learns whether the attempt was finalized while offline. */
  private watch() {
    clearTimeout(this.watchTimer);
    const { socket, connection } = this;
    if (!socket || this.stopped) return;
    socket.emitWithAck(CLIENT_EVENTS.ATTEMPT_WATCH, { attemptId: this.attemptId }).then(
      (ack) => {
        if (this.connection !== connection || this.stopped) return;
        this.watched = true;
        this.ackLost = false;
        this.changed();
        if (!ack.ok) return this.replay();
        this.clock.sample(ack.data.serverNow);
        if (ack.data.status !== 'in_progress') return this.finalized();
        if (ack.data.deadlineAt !== null) this.setDeadline(ack.data.deadlineAt);
        this.inSync = true;
        this.watchListener?.(ack.data);
        for (const resolve of this.syncWaiters) resolve();
        this.syncWaiters.clear();
        // A pause or a resume may have happened while offline.
        if ((ack.data.pausedAt ?? null) !== null) return this.setPaused(true);
        if (this.paused) return this.setPaused(false);
        this.replay();
      },
      () => {
        if (this.connection !== connection || this.stopped) return;
        this.ackLost = true;
        this.watchTimer = setTimeout(() => this.watch(), RETRY_MS);
        this.changed();
      },
    );
  }

  /** Every waiting answer goes now, in `clientSeq` order, 10 per second. */
  private replay() {
    this.clearTimers();
    for (const questionId of Object.keys(this.pending)) this.due.set(questionId, 'replay');
    this.pump();
  }

  /** Sends what is due, lowest `clientSeq` first, as fast as the pacer allows. */
  private pump() {
    clearTimeout(this.pumpTimer);
    // The replay after the next attempt:watch or resume picks up what is due now.
    while (this.watched && !this.paused && !this.stopped) {
      const next = [...this.due]
        .filter(([questionId]) => this.isUnsent(questionId))
        .sort(([a], [b]) => this.pending[a]!.clientSeq - this.pending[b]!.clientSeq)[0];
      if (!next) return this.due.clear();
      const [questionId, how] = next;
      const delay = this.pacer.waitMs(how === 'replay');
      if (delay > 0) {
        this.pumpTimer = setTimeout(() => this.pump(), delay);
        return;
      }
      this.due.delete(questionId);
      this.send(questionId);
    }
  }

  /** Waiting, and this very change isn't already on its way. */
  private isUnsent(questionId: string) {
    const entry = this.pending[questionId];
    return !!entry && this.flights.get(questionId)?.clientSeq !== entry.clientSeq;
  }

  /** Only pump() calls this. */
  private send(questionId: string) {
    const entry = this.pending[questionId];
    const socket = this.socket;
    if (!entry || !socket) return;
    const timeSpentMs = this.takeSpent(questionId);
    const flight: Flight = { clientSeq: entry.clientSeq };
    this.flights.set(questionId, flight);
    this.pacer.sent();
    /** True when no newer send of the question, and no reconnect, came after this one. */
    const land = () => {
      const isLatest = this.flights.get(questionId) === flight;
      if (isLatest) this.flights.delete(questionId);
      return isLatest;
    };
    const payload = {
      attemptId: this.attemptId,
      questionId,
      response: entry.response,
      clientSeq: entry.clientSeq,
      timeSpentMs,
    };
    socket.emitWithAck(CLIENT_EVENTS.ANSWER_SAVE, payload).then(
      (ack) => {
        land();
        if (this.stopped) return;
        if (ack.ok) return this.onSaved(questionId, entry, ack.data, timeSpentMs);
        this.addSpent(questionId, timeSpentMs);
        this.onRefused(questionId, entry, ack.error);
      },
      () => {
        // No ack in time: it stays waiting. Connected, it goes again by itself; otherwise the
        // next connect replays it.
        this.addSpent(questionId, timeSpentMs);
        if (!land() || this.stopped || !this.socket?.socket.connected) return;
        this.ackLost = true;
        if (!this.paused) this.schedule(questionId, RETRY_MS, 'replay');
        this.changed();
      },
    );
  }

  private onSaved(
    questionId: string,
    sent: Pending,
    { clientSeq: stored, stale }: ClientEventAckData['answer:save'],
    timeSpentMs: number,
  ) {
    this.ackLost = false;
    // Later edits in this tab must never fall behind what the server has stored.
    this.raiseSeq(stored);
    const latest = this.pending[questionId];
    if (stale && stored > sent.clientSeq && latest && !latest.restored) {
      // Another tab stored a newer save, so the server kept that one. This tab's latest edit
      // wins: send it again above the stored seq. It stays waiting until then.
      this.addSpent(questionId, timeSpentMs);
      if (latest.clientSeq <= stored) {
        // A new object: in-flight sends keep the seq they were sent with.
        this.setPending(questionId, { ...latest, clientSeq: this.nextSeq() });
        if (!this.paused) this.schedule(questionId, 0, 'now');
      }
    } else if (latest && latest.clientSeq <= sent.clientSeq) {
      // Otherwise a newer change came in meanwhile: keep that one.
      this.dropPending(questionId);
    }
    this.changed();
  }

  private onRefused(
    questionId: string,
    sent: Pending,
    { code, message }: { code: ErrorCode; message: string },
  ) {
    if (FINAL_CODES.includes(code)) {
      this.events.onError(message);
      this.finalized();
    } else if (code === 'SESSION_PAUSED') {
      // Not lost: it waits for the resume. The page shows "Paused by your teacher".
      this.setPaused(true);
      this.pausedListener?.();
    } else if (RETRY_CODES.includes(code)) {
      if (!this.paused) this.schedule(questionId, RETRY_MS, 'replay');
    } else {
      // Not valid for this question: it will never be saved.
      if (this.pending[questionId]?.clientSeq === sent.clientSeq) this.dropPending(questionId);
      this.events.onError(message);
      this.changed();
    }
  }

  private stop() {
    this.stopped = true;
    this.locked = true;
    this.clearTimers();
    clearTimeout(this.watchTimer);
    this.changed();
  }

  /** Time ran out or the attempt was submitted: what is still waiting is lost. */
  private finalized() {
    if (this.stopped) return;
    this.resolveFlush();
    this.leave();
    this.finalizedListener?.();
  }

  private schedule(questionId: string, delayMs: number, how: 'now' | 'replay') {
    clearTimeout(this.timers.get(questionId));
    this.timers.set(
      questionId,
      setTimeout(() => {
        this.timers.delete(questionId);
        this.due.set(questionId, how);
        this.pump();
      }, delayMs),
    );
  }

  private clearTimers() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    clearTimeout(this.pumpTimer);
    this.due.clear();
  }

  private nextSeq(): number {
    this.raiseSeq(this.seq + 1);
    return this.seq;
  }

  private raiseSeq(seq: number) {
    if (seq <= this.seq) return;
    this.seq = seq;
    writeJson(SEQ_KEY(this.attemptId), this.seq);
  }

  private setPending(questionId: string, entry: Pending) {
    this.pending[questionId] = entry;
    this.persist();
    this.enqueue(questionId, entry);
  }

  private dropPending(questionId: string) {
    const entry = this.pending[questionId];
    if (!entry) return;
    delete this.pending[questionId];
    this.persist();
    void removeAnswer(this.attemptId, questionId, entry);
  }

  private persist() {
    writeJson(PENDING_KEY(this.attemptId), this.pending);
  }

  private enqueue(questionId: string, { response, clientSeq }: Pending) {
    void putAnswer(this.attemptId, questionId, { response, clientSeq, savedAt: Date.now() });
  }

  private addSpent(questionId: string, ms: number) {
    this.spent.set(questionId, (this.spent.get(questionId) ?? 0) + Math.max(0, ms));
  }

  private takeSpent(questionId: string): number {
    if (this.current?.questionId === questionId) this.show(questionId);
    const ms = this.spent.get(questionId) ?? 0;
    this.spent.delete(questionId);
    return Math.min(Math.round(ms), MAX_TIME_SPENT_MS);
  }

  private saveState(): SaveState {
    const isWaiting = this.isWaiting();
    const connected = this.socket?.socket.connected === true;
    if (!this.restarting) {
      if (!connected && (isWaiting || this.wasConnected)) return 'offline';
      if (isWaiting && this.ackLost) return 'offline';
    }
    return isWaiting ? 'saving' : 'saved';
  }

  private build(): AutosaveSnapshot {
    return {
      answers: this.answers,
      status: this.saveState(),
      locked: this.locked || this.paused,
    };
  }

  private changed() {
    if (this.drained.size > 0 && this.isDrained()) this.resolveFlush();
    if (this.settling.size > 0 && this.isSettled()) for (const done of [...this.settling]) done();
    const next = this.build();
    const { answers, status, locked } = this.snapshot;
    if (next.answers === answers && next.status === status && next.locked === locked) return;
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}

/** The default for `queued`: one object, so it isn't a new value on each render. */
const NOTHING_QUEUED: Record<string, QueuedAnswer> = {};

interface UseAnswerOptions {
  attemptId: string;
  /** From GET /api/student/attempt. Read once. */
  serverAnswers: StudentAttempt['answers'];
  /** Answers this device still had waiting when the exam opened (useAttempt). Read once. */
  queued?: Record<string, QueuedAnswer>;
  socket: AppSocket | null;
  /** The question on screen. */
  currentQuestionId: string | undefined;
  /** The server says the attempt is already finalized (watch, or a refused save). */
  onFinalized?: () => void;
  /** The server is restarting (server:restarting): the drop that follows isn't "Offline". */
  restarting?: boolean;
  /** The server's deadline, which a resume moves; null when there is none yet. */
  deadlineAt?: number | null;
  /** The teacher has paused the session (from session:paused / resumed and the watch). */
  paused?: boolean;
  /** A save was refused with SESSION_PAUSED: the session is paused. */
  onPaused?: () => void;
  /** What attempt:watch said on a (re)connect: the deadline and whether the session is paused. */
  onWatch?: (data: WatchData) => void;
  clock?: ServerClock;
}

/** The attempt's answers, the header's save status, and the way to change an answer. */
export function useAnswer({
  attemptId,
  serverAnswers,
  queued = NOTHING_QUEUED,
  socket,
  currentQuestionId,
  onFinalized,
  restarting = false,
  deadlineAt = null,
  paused = false,
  onPaused,
  onWatch,
  clock = serverClock,
}: UseAnswerOptions) {
  const [autosave] = useState(
    () =>
      new Autosave(attemptId, serverAnswers, queued, clock, {
        onError: (message) => toast.error(message),
      }),
  );
  // Before attach, so a finalize seen on the first attempt:watch reaches it.
  useEffect(() => autosave.setOnFinalized(onFinalized), [autosave, onFinalized]);
  useEffect(() => autosave.setSessionListeners(onPaused, onWatch), [autosave, onPaused, onWatch]);
  useEffect(() => autosave.setRestarting(restarting), [autosave, restarting]);
  // Before setPaused: a resume brings the new deadline with it.
  useEffect(() => autosave.setDeadline(deadlineAt), [autosave, deadlineAt]);
  useEffect(() => autosave.setPaused(paused), [autosave, paused]);
  useEffect(() => autosave.attach(socket), [autosave, socket]);
  useEffect(() => autosave.show(currentQuestionId), [autosave, currentQuestionId]);
  const snapshot = useSyncExternalStore(
    autosave.subscribe,
    autosave.getSnapshot,
    autosave.getSnapshot,
  );
  const { save, freeze, unfreeze, flush, settle, leave, sync } = autosave;
  return { ...snapshot, save, freeze, unfreeze, flush, settle, leave, sync };
}
