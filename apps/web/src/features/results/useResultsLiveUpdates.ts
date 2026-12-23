'use client';

import type { ServerToClientEvents } from '@gradify/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { createSocket } from '@/lib/socket';
import { resultsKey } from './api';

/**
 * Keeps the results up to date while the session runs, with no polling (CLAUDE.md, free-tier
 * rules). Watches the session's roster (docs/SOCKET-EVENTS.md, live:watch) and fetches the
 * results again when the number submitted changes, when the session ends, and after a
 * reconnect, which may have missed an update. Opens no socket once the session has ended.
 * `submitted` is the number in the results last fetched.
 */
export function useResultsLiveUpdates(
  sessionId: string,
  isUnderWay: boolean,
  submitted: number | undefined,
): void {
  const client = useQueryClient();
  const lastSubmitted = useRef(submitted);

  useEffect(() => {
    lastSubmitted.current = submitted;
  }, [submitted]);

  useEffect(() => {
    if (!isUnderWay) return;
    const app = createSocket({ kind: 'teacher' });
    let hasConnected = false;
    const refresh = () => void client.invalidateQueries({ queryKey: resultsKey(sessionId) });
    const watch = () => {
      app.emitWithAck('live:watch', { sessionId }).catch(() => {});
    };

    const onConnect = () => {
      watch();
      if (hasConnected) refresh();
      hasConnected = true;
    };
    const onUpdate: ServerToClientEvents['roster:update'] = ({ sessionId: id, counts }) => {
      if (id !== sessionId || counts.submitted === lastSubmitted.current) return;
      lastSubmitted.current = counts.submitted;
      refresh();
    };
    const onEnded: ServerToClientEvents['session:ended'] = ({ sessionId: id }) => {
      if (id === sessionId) refresh();
    };

    app.socket.on('connect', onConnect);
    app.socket.on('roster:update', onUpdate);
    app.socket.on('session:ended', onEnded);
    if (app.socket.connected) onConnect();

    return () => {
      app.socket.off('connect', onConnect);
      app.socket.off('roster:update', onUpdate);
      app.socket.off('session:ended', onEnded);
      // The server also leaves the room when the socket closes; this says so sooner.
      if (app.socket.connected) app.emitWithAck('live:unwatch', { sessionId }).catch(() => {});
      app.close();
    };
  }, [sessionId, isUnderWay, client]);
}
