'use client';

import type { ServerToClientEvents } from '@gradify/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { createSocket } from '@/lib/socket';
import { resultsKey } from './api';

/**
 * Keeps the results up to date while the session runs, with no polling (CLAUDE.md, free-tier
 * rules). Watches the session's roster (docs/SOCKET-EVENTS.md, live:watch) and fetches the
 * results again when the number submitted or joined changes, when a student's monitoring flags
 * change (the submissions list shows them), when the session ends, and after a reconnect, which
 * may have missed an update. Progress alone (answers saved) fetches nothing. Opens no socket once
 * the session has ended. `submitted` and `participants` are the numbers in the results last
 * fetched.
 */
export function useResultsLiveUpdates(
  sessionId: string,
  isUnderWay: boolean,
  submitted: number | undefined,
  participants?: number,
): void {
  const client = useQueryClient();
  const lastSubmitted = useRef(submitted);
  const lastJoined = useRef(participants);

  useEffect(() => {
    lastSubmitted.current = submitted;
  }, [submitted]);
  useEffect(() => {
    lastJoined.current = participants;
  }, [participants]);

  useEffect(() => {
    if (!isUnderWay) return;
    const app = createSocket({ kind: 'teacher' });
    let hasConnected = false;
    /** Each student's flag count as last seen in an update. */
    const flagCounts = new Map<string, number>();
    const refresh = () => void client.invalidateQueries({ queryKey: resultsKey(sessionId) });
    const watch = () => {
      app.emitWithAck('live:watch', { sessionId }).catch(() => {});
    };

    const onConnect = () => {
      watch();
      if (hasConnected) refresh();
      hasConnected = true;
    };
    const onUpdate: ServerToClientEvents['roster:update'] = ({ sessionId: id, counts, rows }) => {
      if (id !== sessionId) return;
      // A row is in an update only when it changed, so a flag count not seen before is news.
      const flagsChanged = rows.some(
        ({ participantId, flagCount }) => (flagCounts.get(participantId) ?? 0) !== flagCount,
      );
      for (const { participantId, flagCount } of rows) flagCounts.set(participantId, flagCount);
      const changed =
        flagsChanged ||
        counts.submitted !== lastSubmitted.current ||
        (lastJoined.current !== undefined && counts.joined !== lastJoined.current);
      lastSubmitted.current = counts.submitted;
      lastJoined.current = counts.joined;
      if (changed) refresh();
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
