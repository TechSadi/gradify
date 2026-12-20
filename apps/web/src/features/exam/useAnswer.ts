'use client';

import {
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
import type { SaveState } from './SaveStatus';
import { markDropped, PENDING_KEY, readJson, SEQ_KEY, writeJson } from './storage';
import { type ServerClock, serverClock } from './useServerClock';

// Autosave (docs/ARCHITECTURE.md, Autosave; docs/SOCKET-EVENTS.md, answer:save). Every change
// shows at once and waits in sessionStorage until the server acknowledges it, so a refresh, a
// dropped connection or a lost ack loses nothing. The IndexedDB queue comes in milestone 3.

/** Replaying waiting answers is paced at 10 per second (SOCKET-EVENTS, Rate limits). */
const REPLAY_GAP_MS = 100;
/** A refused save that may work later (RATE_LIMITED, INTERNAL_ERROR) is tried again after this. */
const RETRY_MS = 2_000;
/** The answer can't be saved any more: input locks. */
const LOCKING_CODES: readonly ErrorCode[] = ['DEADLINE_PASSED', 'ATTEMPT_SUBMITTED'];
const RETRY_CODES: readonly ErrorCode[] = ['RATE_LIMITED', 'INTERNAL_ERROR'];
/** The attempt is finalized: answers still waiting will never be saved. */
const FINAL_CODES: readonly ErrorCode[] = ['DEADLINE_PASSED', 'ATTEMPT_SUBMITTED'];
/** How long submit waits for the waiting answers before it goes ahead (docs/ARCHITECTURE.md, Submit). */
export const FLUSH_TIMEOUT_MS = 3_000;

/** What attempt:watch says on each (re)connect. */
export type WatchData = ClientEventAckData['attempt:watch'];

interface Pending {
  response: AnswerResponse;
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
      pending[questionId] = { response: response.data, clientSeq: entry!.clientSeq! };
    }
  }
  return pending;
}

/** The answers of one attempt and their way to the server. */
class Autosave {
  private readonly pending: Record<string, Pending>;
  private seq: number;
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly listeners = new Set<() => void>();
  private socket: AppSocket | null = null;
  /** An ack went missing: offline until the next ack or (re)connect. */
  private ackLost = false;
  /** Refused for good: nothing more is sent. */
  private stopped = false;
  private locked = false;
  /**
   * The teacher paused the session: nothing is sent or taken, and the waiting answers stay
   * waiting until the resume replays them.
   */
  private paused = false;
  private answers: Record<string, AnswerResponse | undefined>;
  private snapshot: AutosaveSnapshot;
  /** Time on each question since its last save. */
  private readonly spent = new Map<string, number>();
  private current: { questionId: string; since: number } | null = null;
  /** flush() calls waiting for every answer to be acknowledged. */
  private readonly drained = new Set<() => void>();
  /** Told when the server says the attempt is already finalized: time to show the result. */
  private finalizedListener: (() => void) | undefined;
  /** Told when a save is refused because the session is paused. */
  private pausedListener: (() => void) | undefined;
  /** Told what attempt:watch says, on each (re)connect. */
  private watchListener: ((data: WatchData) => void) | undefined;

  constructor(
    private readonly attemptId: string,
    serverAnswers: StudentAttempt['answers'],
    private readonly clock: ServerClock,
    private readonly events: AutosaveEvents,
  ) {
    this.answers = Object.fromEntries(
      Object.entries(serverAnswers).map(([id, { response }]) => [id, response]),
    );
    // A change made just before a refresh wins over the server's older copy.
    this.pending = readPending(attemptId);
    for (const [questionId, entry] of Object.entries(this.pending)) {
      const saved = serverAnswers[questionId];
      if (saved && saved.clientSeq >= entry.clientSeq) delete this.pending[questionId];
      else this.answers[questionId] = entry.response;
    }
    this.persist();
    const storedSeq = readJson(SEQ_KEY(attemptId));
    this.seq = Math.max(
      typeof storedSeq === 'number' ? storedSeq : 0,
      ...Object.values(serverAnswers).map(({ clientSeq }) => clientSeq),
      ...Object.values(this.pending).map(({ clientSeq }) => clientSeq),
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
    if (!socket) {
      this.changed();
      return () => this.clearTimers();
    }
    const onConnect = () => this.onConnect();
    const onDisconnect = () => this.changed();
    socket.socket.on('connect', onConnect);
    socket.socket.on('disconnect', onDisconnect);
    if (socket.socket.connected) this.onConnect();
    else this.changed();
    return () => {
      socket.socket.off('connect', onConnect);
      socket.socket.off('disconnect', onDisconnect);
      this.clearTimers();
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
    this.pending[questionId] = { response, clientSeq: this.nextSeq() };
    this.persist();
    this.schedule(questionId, AUTOSAVE_DEBOUNCE_MS);
    this.changed();
  };

  /** Time is up or the student submitted: send what is waiting now, then take no more changes. */
  readonly freeze = () => {
    if (this.locked) return;
    this.locked = true;
    for (const questionId of this.inSeqOrder()) {
      clearTimeout(this.timers.get(questionId));
      this.timers.delete(questionId);
      this.send(questionId);
    }
    this.changed();
  };

  /**
   * Freezes, then resolves once every waiting answer is acknowledged, the server refuses for
   * good, or `timeoutMs` passes. Never rejects: submit goes ahead with what the server has.
   */
  readonly flush = (timeoutMs = FLUSH_TIMEOUT_MS): Promise<void> => {
    this.freeze();
    if (this.isDrained()) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.drained.delete(done);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      this.drained.add(done);
    });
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

  /** Paused: hold everything. Resumed: send what is waiting, 10 per second. */
  setPaused(paused: boolean) {
    if (paused === this.paused) return;
    this.paused = paused;
    if (paused) this.clearTimers();
    else this.replay();
    this.changed();
  }

  private isDrained() {
    return this.stopped || Object.keys(this.pending).length === 0;
  }

  private onConnect() {
    this.ackLost = false;
    this.changed();
    const socket = this.socket;
    if (!socket) return;
    // Resyncs the clock and says whether the attempt was finalized while offline.
    socket.emitWithAck(CLIENT_EVENTS.ATTEMPT_WATCH, { attemptId: this.attemptId }).then(
      (ack) => {
        if (this.socket !== socket) return;
        if (!ack.ok) return this.replay();
        this.clock.sample(ack.data.serverNow);
        if (ack.data.status !== 'in_progress') return this.finalized();
        this.watchListener?.(ack.data);
        // A pause or a resume may have happened while offline.
        if ((ack.data.pausedAt ?? null) !== null) return this.setPaused(true);
        if (this.paused) return this.setPaused(false);
        this.replay();
      },
      () => {
        this.ackLost = true;
        this.changed();
      },
    );
  }

  /** Waiting answers in `clientSeq` order, 10 per second. */
  private replay() {
    this.inSeqOrder().forEach((questionId, index) =>
      this.schedule(questionId, index * REPLAY_GAP_MS),
    );
  }

  private send(questionId: string) {
    const entry = this.pending[questionId];
    const socket = this.socket;
    if (this.stopped || this.paused || !entry) return;
    if (!socket?.socket.connected) {
      this.changed();
      return;
    }
    const payload = {
      attemptId: this.attemptId,
      questionId,
      response: entry.response,
      clientSeq: entry.clientSeq,
      timeSpentMs: this.takeSpent(questionId),
    };
    socket.emitWithAck(CLIENT_EVENTS.ANSWER_SAVE, payload).then(
      (ack) => {
        if (ack.ok) {
          this.ackLost = false;
          const stored = ack.data.clientSeq;
          // Later edits in this tab must never fall behind what the server has stored.
          this.raiseSeq(stored);
          if (ack.data.stale && stored > entry.clientSeq) {
            // Another tab stored a newer save, so the server kept that one. This tab's latest
            // edit wins: send it again above the stored seq. It stays waiting until then.
            const latest = this.pending[questionId];
            if (latest && latest.clientSeq <= stored) {
              // A new object: in-flight sends keep the seq they were sent with.
              this.pending[questionId] = { ...latest, clientSeq: this.nextSeq() };
              this.persist();
              this.schedule(questionId, 0);
            }
            this.changed();
            return;
          }
          // A newer change may have come in meanwhile: keep that one.
          if ((this.pending[questionId]?.clientSeq ?? Infinity) <= entry.clientSeq) {
            delete this.pending[questionId];
            this.persist();
          }
          this.changed();
          return;
        }
        const { code, message } = ack.error;
        if (FINAL_CODES.includes(code)) {
          this.events.onError(message);
          this.finalized();
        } else if (code === 'SESSION_PAUSED') {
          // Not lost: it waits for the resume. The page shows "Paused by your teacher".
          this.setPaused(true);
          this.pausedListener?.();
        } else if (LOCKING_CODES.includes(code)) {
          this.events.onError(message);
          this.stop();
        } else if (RETRY_CODES.includes(code)) {
          this.schedule(questionId, RETRY_MS);
        } else {
          // Not valid for this question: it will never be saved.
          if (this.pending[questionId]?.clientSeq === entry.clientSeq) {
            delete this.pending[questionId];
            this.persist();
          }
          this.events.onError(message);
          this.changed();
        }
      },
      () => {
        // No ack in time: it stays waiting and goes again on the next connect.
        this.ackLost = true;
        this.changed();
      },
    );
  }

  private stop() {
    this.stopped = true;
    this.locked = true;
    this.clearTimers();
    this.changed();
  }

  /** Time ran out or the attempt was submitted: what is still waiting is lost. */
  private finalized() {
    if (this.stopped) return;
    if (Object.keys(this.pending).length > 0) markDropped(this.attemptId);
    this.stop();
    this.finalizedListener?.();
  }

  private schedule(questionId: string, delayMs: number) {
    clearTimeout(this.timers.get(questionId));
    this.timers.set(
      questionId,
      setTimeout(() => {
        this.timers.delete(questionId);
        this.send(questionId);
      }, delayMs),
    );
  }

  private clearTimers() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  private inSeqOrder(): string[] {
    return Object.entries(this.pending)
      .sort(([, a], [, b]) => a.clientSeq - b.clientSeq)
      .map(([questionId]) => questionId);
  }

  private nextSeq(): number {
    this.seq += 1;
    writeJson(SEQ_KEY(this.attemptId), this.seq);
    return this.seq;
  }

  private raiseSeq(seq: number) {
    if (seq <= this.seq) return;
    this.seq = seq;
    writeJson(SEQ_KEY(this.attemptId), this.seq);
  }

  private persist() {
    writeJson(PENDING_KEY(this.attemptId), this.pending);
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

  private build(): AutosaveSnapshot {
    const waiting = Object.keys(this.pending).length > 0;
    const online = this.socket?.socket.connected === true && !this.ackLost;
    return {
      answers: this.answers,
      status: !waiting ? 'saved' : online ? 'saving' : 'offline',
      locked: this.locked || this.paused,
    };
  }

  private changed() {
    if (this.drained.size > 0 && this.isDrained()) {
      for (const done of [...this.drained]) done();
    }
    const next = this.build();
    const { answers, status, locked } = this.snapshot;
    if (next.answers === answers && next.status === status && next.locked === locked) return;
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}

interface UseAnswerOptions {
  attemptId: string;
  /** From GET /api/student/attempt. Read once. */
  serverAnswers: StudentAttempt['answers'];
  socket: AppSocket | null;
  /** The question on screen. */
  currentQuestionId: string | undefined;
  /** The server says the attempt is already finalized (watch, or a refused save). */
  onFinalized?: () => void;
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
  socket,
  currentQuestionId,
  onFinalized,
  paused = false,
  onPaused,
  onWatch,
  clock = serverClock,
}: UseAnswerOptions) {
  const [autosave] = useState(
    () =>
      new Autosave(attemptId, serverAnswers, clock, {
        onError: (message) => toast.error(message),
      }),
  );
  // Before attach, so a finalize seen on the first attempt:watch reaches it.
  useEffect(() => autosave.setOnFinalized(onFinalized), [autosave, onFinalized]);
  useEffect(() => autosave.setSessionListeners(onPaused, onWatch), [autosave, onPaused, onWatch]);
  useEffect(() => autosave.setPaused(paused), [autosave, paused]);
  useEffect(() => autosave.attach(socket), [autosave, socket]);
  useEffect(() => autosave.show(currentQuestionId), [autosave, currentQuestionId]);
  const snapshot = useSyncExternalStore(
    autosave.subscribe,
    autosave.getSnapshot,
    autosave.getSnapshot,
  );
  return { ...snapshot, save: autosave.save, freeze: autosave.freeze, flush: autosave.flush };
}
