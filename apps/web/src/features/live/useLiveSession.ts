'use client';

import {
  CLIENT_EVENTS,
  nextBoundary,
  type ServerToClientEvents,
  SESSION_END_ACK_TIMEOUT_MS,
} from '@gradify/shared';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { messageOf } from '@/features/auth/formErrors';
import {
  createServerClock,
  runAtServerTime,
  type ServerClock,
  startClockSync,
} from '@/features/exam/useServerClock';
import { AckTimeoutError, type AppSocket, createSocket } from '@/lib/socket';
import { useConnection } from '@/lib/useConnection';
import { INITIAL_LIVE_STATE, liveReducer, type LiveState } from './liveReducer';
import { LIVE } from './messages';

/** After a window boundary, so the server already counts the new state. */
const BOUNDARY_MARGIN_MS = 500;

/** Waits before asking again after a failed watch; the last one repeats. */
const WATCH_RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 10_000] as const;
/** Added at random, so many views don't all ask at once after a server problem. */
const WATCH_RETRY_JITTER_MS = 500;

/** The teacher's session commands (docs/SOCKET-EVENTS.md, Events: live classroom). */
export type LiveCommand = 'start' | 'pause' | 'resume' | 'end';

/** What a "Let them continue on another device" came to. */
export type AllowRejoinResult = { ok: true; until: number } | { ok: false; error: string };

export interface LiveSessionView extends LiveState {
  /** Asks for the snapshot again, after a failed watch. */
  retry: () => void;
  connected: boolean;
  /** The server said it is restarting: a quiet "Reconnecting…" for now. */
  restarting: boolean;
  /** Tries to connect now, without waiting for the next attempt. */
  retryNow: () => void;
  /**
   * Sends a command and resolves with the message to show when it failed (a refusal, or no ack
   * in 8 s, or 60 s for `end`), or null. The state itself changes with the session:* event that
   * follows.
   */
  send: (command: LiveCommand) => Promise<string | null>;
  /** The command waiting for its ack. */
  pending: LiveCommand | null;
  /**
   * Opens a 10-minute window in which this student can continue on another device
   * (participant:allow-rejoin). Resolves with when it closes, or the message to show.
   */
  allowRejoin: (participantId: string) => Promise<AllowRejoinResult>;
  /** The server's clock, for the time left. */
  clock: ServerClock;
}

const EVENTS = {
  start: 'session:start',
  pause: 'session:pause',
  resume: 'session:resume',
  end: 'session:end',
} as const;

/**
 * The teacher's live view of one session (docs/SOCKET-EVENTS.md, Events: live classroom).
 * Watches on every connect, so a reconnect replaces the state with a fresh snapshot, merges
 * roster:update and the session:* events, and unwatches when the page closes. A watch that fails
 * while connected is sent again until it works.
 */
export function useLiveSession(sessionId: string): LiveSessionView {
  const [state, dispatch] = useReducer(liveReducer, INITIAL_LIVE_STATE);
  const [clock] = useState(createServerClock);
  const [pending, setPending] = useState<LiveCommand | null>(null);
  const watchRef = useRef<() => void>(() => {});
  const [app, setApp] = useState<AppSocket | null>(null);
  const connection = useConnection(app);

  useEffect(() => {
    const created = createSocket({ kind: 'teacher' });
    // The socket is an external system: keeping it in state is what makes the page use it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setApp(created);
    let isActive = true;
    /** Only the latest watch counts: an older ack would bring back an older snapshot. */
    let round = 0;
    let failures = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const onFailed = (message: string) => {
      dispatch({ type: 'failed', message });
      // While disconnected, the next connection watches again.
      if (!created.socket.connected) return;
      const last = WATCH_RETRY_DELAYS_MS.length - 1;
      const delay = WATCH_RETRY_DELAYS_MS[Math.min(failures, last)] ?? 0;
      failures += 1;
      retryTimer = setTimeout(watch, delay + Math.random() * WATCH_RETRY_JITTER_MS);
    };

    const watch = () => {
      clearTimeout(retryTimer);
      const mine = ++round;
      const isCurrent = () => isActive && mine === round;
      created.emitWithAck('live:watch', { sessionId }).then(
        (ack) => {
          if (!isCurrent()) return;
          if (ack.ok) {
            failures = 0;
            const { session, counts, roster, serverNow } = ack.data;
            clock.sample(serverNow);
            dispatch({ type: 'snapshot', session, counts, roster });
          } else if (ack.error.code === 'NOT_FOUND' || ack.error.code === 'VALIDATION_ERROR') {
            // Another teacher's session, or an id that can't be one.
            dispatch({ type: 'notFound' });
          } else {
            onFailed(ack.error.message);
          }
        },
        (error: unknown) => {
          if (isCurrent()) onFailed(messageOf(error));
        },
      );
    };

    const onConnect = () => {
      failures = 0;
      watch();
    };
    const onDisconnect = () => clearTimeout(retryTimer);
    const onUpdate: ServerToClientEvents['roster:update'] = ({ sessionId: id, counts, rows }) =>
      dispatch({ type: 'update', sessionId: id, counts, rows });
    const onStarted: ServerToClientEvents['session:started'] = (payload) => {
      clock.sample(payload.serverNow);
      dispatch({ type: 'sessionStarted', ...payload });
    };
    const onPaused: ServerToClientEvents['session:paused'] = ({
      sessionId: id,
      pausedAt,
      serverNow,
    }) => {
      clock.sample(serverNow);
      dispatch({ type: 'sessionPaused', sessionId: id, pausedAt });
    };
    const onResumed: ServerToClientEvents['session:resumed'] = ({
      sessionId: id,
      endsAt,
      serverNow,
    }) => {
      clock.sample(serverNow);
      dispatch({ type: 'sessionResumed', sessionId: id, endsAt });
    };
    const onEnded: ServerToClientEvents['session:ended'] = ({
      sessionId: id,
      reason,
      serverNow,
    }) => {
      clock.sample(serverNow);
      dispatch({ type: 'sessionEnded', sessionId: id, reason });
    };

    created.socket.on('connect', onConnect);
    created.socket.on('disconnect', onDisconnect);
    created.socket.on('roster:update', onUpdate);
    created.socket.on('session:started', onStarted);
    created.socket.on('session:paused', onPaused);
    created.socket.on('session:resumed', onResumed);
    created.socket.on('session:ended', onEnded);
    // clock:ping works from any socket: the time left follows the server's clock.
    const stopClock = startClockSync(created, clock);
    watchRef.current = watch;

    return () => {
      isActive = false;
      clearTimeout(retryTimer);
      watchRef.current = () => {};
      setApp(null);
      stopClock();
      created.socket.off('connect', onConnect);
      created.socket.off('disconnect', onDisconnect);
      created.socket.off('roster:update', onUpdate);
      created.socket.off('session:started', onStarted);
      created.socket.off('session:paused', onPaused);
      created.socket.off('session:resumed', onResumed);
      created.socket.off('session:ended', onEnded);
      // The server also leaves the room when the socket closes; this says so sooner.
      if (created.socket.connected) {
        created.emitWithAck('live:unwatch', { sessionId }).catch(() => {});
      }
      created.close();
    };
  }, [sessionId, clock]);

  // A scheduled exam opens with no event, so ask again at the next opening or closing. Only
  // times still ahead count: an answer that still shows the old state isn't asked for again.
  const { session } = state;
  useEffect(() => {
    if (session?.mode !== 'scheduled') return;
    const next = nextBoundary(session, clock.now());
    if (next === null) return;
    return runAtServerTime(next + BOUNDARY_MARGIN_MS, () => watchRef.current(), clock);
  }, [session, clock]);

  const send = useCallback(
    async (command: LiveCommand): Promise<string | null> => {
      if (!app) return LIVE.commandTimeout;
      setPending(command);
      try {
        const ack = await (command === 'end'
          ? app.emitWithAck(EVENTS.end, { sessionId }, SESSION_END_ACK_TIMEOUT_MS)
          : app.emitWithAck(EVENTS[command], { sessionId }));
        if (!ack.ok) {
          // Someone (another tab, the end timer) changed it first: show what it is now.
          if (ack.error.code === 'INVALID_TRANSITION') {
            watchRef.current();
            // For an end it means the session has already ended: what the teacher asked for.
            if (command === 'end') return null;
          }
          return ack.error.message;
        }
        // The acks that carry the new times move the view at once; the events confirm it.
        if (command === 'start' && 'endsAt' in ack.data) {
          const { endsAt, serverNow } = ack.data;
          clock.sample(serverNow);
          dispatch({ type: 'sessionStarted', sessionId, endsAt, serverNow });
        } else if (command === 'end') {
          dispatch({ type: 'sessionEnded', sessionId, reason: 'teacher' });
        }
        return null;
      } catch (error) {
        return error instanceof AckTimeoutError ? LIVE.commandTimeout : messageOf(error);
      } finally {
        setPending(null);
      }
    },
    [app, sessionId, clock],
  );

  const allowRejoin = useCallback(
    async (participantId: string): Promise<AllowRejoinResult> => {
      if (!app) return { ok: false, error: LIVE.commandTimeout };
      try {
        const ack = await app.emitWithAck(CLIENT_EVENTS.PARTICIPANT_ALLOW_REJOIN, {
          sessionId,
          participantId,
        });
        return ack.ok
          ? { ok: true, until: ack.data.until }
          : { ok: false, error: ack.error.message };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof AckTimeoutError ? LIVE.commandTimeout : messageOf(error),
        };
      }
    },
    [app, sessionId],
  );

  const retry = useCallback(() => watchRef.current(), []);
  return { ...state, ...connection, retry, send, pending, allowRejoin, clock };
}
