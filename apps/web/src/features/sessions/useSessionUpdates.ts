'use client';

import { nextBoundary, SERVER_EVENTS } from '@gradify/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { createServerClock, type ServerClock } from '@/features/exam/useServerClock';
import { createSocket } from '@/lib/socket';
import { refreshSessions, useSessions } from './api';

/** After the boundary, so the server already counts the new state. */
const BOUNDARY_MARGIN_MS = 500;
/** setTimeout's longest delay; a later boundary is timed again after that fetch. */
const MAX_DELAY_MS = 2_147_483_647;

/**
 * Keeps the sessions, the dashboard and the exams up to date while a page shows them, with no
 * polling (CLAUDE.md, free-tier rules):
 * - `sessions:changed` in the teacher's room (a session published, started, paused, resumed or
 *   ended, from any tab or device, or by the server's timers), and every reconnect, which may
 *   have missed one;
 * - one timer at the next opening, closing or end, set again after every fetch.
 * Returns the server's clock, read from the list's `serverNow`.
 */
export function useSessionUpdates(): ServerClock {
  const client = useQueryClient();
  const { data, dataUpdatedAt } = useSessions();
  const [clock] = useState(createServerClock);

  useEffect(() => {
    const app = createSocket({ kind: 'teacher' });
    let hasConnected = app.socket.connected;
    const onChanged = () => refreshSessions(client);
    const onConnect = () => {
      if (hasConnected) refreshSessions(client);
      hasConnected = true;
    };
    app.socket.on(SERVER_EVENTS.SESSIONS_CHANGED, onChanged);
    app.socket.on('connect', onConnect);
    return () => {
      app.socket.off(SERVER_EVENTS.SESSIONS_CHANGED, onChanged);
      app.socket.off('connect', onConnect);
      app.close();
    };
  }, [client]);

  useEffect(() => {
    if (!data) return;
    clock.sample(data.serverNow, undefined, dataUpdatedAt);
    const now = clock.now();
    let next: number | null = null;
    for (const session of data.sessions) {
      const boundary = nextBoundary(session, now);
      if (boundary !== null && (next === null || boundary < next)) next = boundary;
    }
    if (next === null) return;
    const delay = Math.min(next - now + BOUNDARY_MARGIN_MS, MAX_DELAY_MS);
    const timer = setTimeout(() => refreshSessions(client), delay);
    return () => clearTimeout(timer);
  }, [data, dataUpdatedAt, clock, client]);

  return clock;
}
