import { SERVER_EVENTS } from '@gradify/shared';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { AppSocket } from './socket';

/** Render may need about a minute to come back: a restart stays quiet this long. */
export const RESTART_QUIET_MS = 90_000;

export interface ConnectionState {
  /** False until the first connection too: ConnectionBanner's 3 s delay hides a normal start. */
  connected: boolean;
  /** From `server:restarting` until the next connection, at most RESTART_QUIET_MS. */
  restarting: boolean;
  retryNow(): void;
}

/**
 * Whether a page's socket is connected, for ConnectionBanner (docs/SOCKET-EVENTS.md, Reconnect
 * behaviour). Also reconnects at once when the browser is back online or the page is visible
 * again, so a phone doesn't wait out Socket.IO's backoff.
 */
export function useConnection(app: AppSocket | null): ConnectionState {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!app) return () => {};
      app.socket.on('connect', onChange);
      app.socket.on('disconnect', onChange);
      return () => {
        app.socket.off('connect', onChange);
        app.socket.off('disconnect', onChange);
      };
    },
    [app],
  );
  const connected = useSyncExternalStore(
    subscribe,
    () => app?.socket.connected ?? false,
    () => false,
  );

  const [restarting, setRestarting] = useState(false);
  useEffect(() => {
    if (!app) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      clearTimeout(timer);
      setRestarting(false);
    };
    const onRestarting = () => {
      clearTimeout(timer);
      timer = setTimeout(stop, RESTART_QUIET_MS);
      setRestarting(true);
    };
    app.socket.on(SERVER_EVENTS.SERVER_RESTARTING, onRestarting);
    app.socket.on('connect', stop);
    return () => {
      app.socket.off(SERVER_EVENTS.SERVER_RESTARTING, onRestarting);
      app.socket.off('connect', stop);
      stop();
    };
  }, [app]);

  const retryNow = useCallback(() => {
    if (app && !app.socket.connected) app.reconnectNow();
  }, [app]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') retryNow();
    };
    window.addEventListener('online', retryNow);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', retryNow);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [retryNow]);

  return { connected, restarting, retryNow };
}
