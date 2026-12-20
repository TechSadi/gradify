'use client';

import type { ServerToClientEvents } from '@gradify/shared';
import { useCallback, useEffect, useReducer, useRef } from 'react';
import { messageOf } from '@/features/auth/formErrors';
import { createSocket } from '@/lib/socket';
import { INITIAL_LIVE_STATE, liveReducer, type LiveState } from './liveReducer';

export interface LiveSessionView extends LiveState {
  /** Asks for the snapshot again, after a failed watch. */
  retry: () => void;
}

/**
 * The teacher's live view of one session (docs/SOCKET-EVENTS.md, Events: live classroom).
 * Watches on every connect, so a reconnect replaces the state with a fresh snapshot, merges
 * roster:update, and unwatches when the page closes.
 */
export function useLiveSession(sessionId: string): LiveSessionView {
  const [state, dispatch] = useReducer(liveReducer, INITIAL_LIVE_STATE);
  const watchRef = useRef<() => void>(() => {});

  useEffect(() => {
    const app = createSocket({ kind: 'teacher' });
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
            const { session, counts, roster } = ack.data;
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

    app.socket.on('connect', onConnect);
    app.socket.on('disconnect', onDisconnect);
    app.socket.on('roster:update', onUpdate);
    watchRef.current = watch;

    return () => {
      isActive = false;
      watchRef.current = () => {};
      app.socket.off('connect', onConnect);
      app.socket.off('disconnect', onDisconnect);
      app.socket.off('roster:update', onUpdate);
      // The server also leaves the room when the socket closes; this says so sooner.
      if (app.socket.connected) {
        app.emitWithAck('live:unwatch', { sessionId }).catch(() => {});
      }
      app.close();
    };
  }, [sessionId]);

  const retry = useCallback(() => watchRef.current(), []);
  return { ...state, retry };
}
