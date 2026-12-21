'use client';

import { CLIENT_EVENTS, nextBoundary, type ServerToClientEvents } from '@gradify/shared';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { messageOf } from '@/features/auth/formErrors';
import {
  createServerClock,
  runAtServerTime,
  type ServerClock,
  startClockSync,
} from '@/features/exam/useServerClock';
import { AckTimeoutError, type AppSocket, createSocket } from '@/lib/socket';
import { INITIAL_LIVE_STATE, liveReducer, type LiveState } from './liveReducer';
import { LIVE } from './messages';

/** After a window boundary, so the server already counts the new state. */
const BOUNDARY_MARGIN_MS = 500;

/** The teacher's session commands (docs/SOCKET-EVENTS.md, Events: live classroom). */
export type LiveCommand = 'start' | 'pause' | 'resume' | 'end';

/** What a "Let them continue on another device" came to. */
export type AllowRejoinResult = { ok: true; until: number } | { ok: false; error: string };

export interface LiveSessionView extends LiveState {
  /** Asks for the snapshot again, after a failed watch. */
  retry: () => void;
  /**
   * Sends a command and resolves with the message to show when it failed (a refusal, or no ack
   * in 8 s), or null. The state itself changes with the session:* event that follows.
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
 * roster:update and the session:* events, and unwatches when the page closes.
 */
export function useLiveSession(sessionId: string): LiveSessionView {
  const [state, dispatch] = useReducer(liveReducer, INITIAL_LIVE_STATE);
  const [clock] = useState(createServerClock);
  const [pending, setPending] = useState<LiveCommand | null>(null);
  const watchRef = useRef<() => void>(() => {});
  const appRef = useRef<AppSocket | null>(null);

  useEffect(() => {
    const app = createSocket({ kind: 'teacher' });
    appRef.current = app;
    let isActive = true;
    /** Only the latest watch counts: an older ack would bring back an older snapshot. */
    let round = 0;

    const watch = () => {
      const mine = ++round;
      const isCurrent = () => isActive && mine === round;
      app.emitWithAck('live:watch', { sessionId }).then(
        (ack) => {
          if (!isCurrent()) return;
          if (ack.ok) {
            const { session, counts, roster, serverNow } = ack.data;
            clock.sample(serverNow);
            dispatch({ type: 'snapshot', session, counts, roster });
          } else if (ack.error.code === 'NOT_FOUND' || ack.error.code === 'VALIDATION_ERROR') {
            // Another teacher's session, or an id that can't be one.
            dispatch({ type: 'notFound' });
          } else {
            dispatch({ type: 'failed', message: ack.error.message });
          }
        },
        (error: unknown) => {
          if (isCurrent()) dispatch({ type: 'failed', message: messageOf(error) });
        },
      );
    };

    const onConnect = () => {
      dispatch({ type: 'connection', connected: true });
      watch();
    };
    const onDisconnect = () => dispatch({ type: 'connection', connected: false });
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

    app.socket.on('connect', onConnect);
    app.socket.on('disconnect', onDisconnect);
    app.socket.on('roster:update', onUpdate);
    app.socket.on('session:started', onStarted);
    app.socket.on('session:paused', onPaused);
    app.socket.on('session:resumed', onResumed);
    app.socket.on('session:ended', onEnded);
    // clock:ping works from any socket: the time left follows the server's clock.
    const stopClock = startClockSync(app, clock);
    watchRef.current = watch;

    return () => {
      isActive = false;
      watchRef.current = () => {};
      appRef.current = null;
      stopClock();
      app.socket.off('connect', onConnect);
      app.socket.off('disconnect', onDisconnect);
      app.socket.off('roster:update', onUpdate);
      app.socket.off('session:started', onStarted);
      app.socket.off('session:paused', onPaused);
      app.socket.off('session:resumed', onResumed);
      app.socket.off('session:ended', onEnded);
      // The server also leaves the room when the socket closes; this says so sooner.
      if (app.socket.connected) {
        app.emitWithAck('live:unwatch', { sessionId }).catch(() => {});
      }
      app.close();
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
      const app = appRef.current;
      if (!app) return LIVE.commandTimeout;
      setPending(command);
      try {
        const ack = await app.emitWithAck(EVENTS[command], { sessionId });
        if (!ack.ok) {
          // Someone (another tab, the end timer) changed it first: show what it is now.
          if (ack.error.code === 'INVALID_TRANSITION') watchRef.current();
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
    [sessionId, clock],
  );

  const allowRejoin = useCallback(
    async (participantId: string): Promise<AllowRejoinResult> => {
      const app = appRef.current;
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
    [sessionId],
  );

  const retry = useCallback(() => watchRef.current(), []);
  return { ...state, retry, send, pending, allowRejoin, clock };
}
