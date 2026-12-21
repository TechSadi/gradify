import type { BrowserContext, WebSocketRoute } from '@playwright/test';

/**
 * Takes the student's network away and gives it back. setOffline alone stops HTTP but leaves
 * an open WebSocket talking, so the exam's socket goes through a route that drops it, and
 * refuses new ones, while offline.
 */
export async function networkSwitch(context: BrowserContext) {
  let offline = false;
  const open = new Map<WebSocketRoute, WebSocketRoute>();
  let onWatched!: () => void;
  const watched = new Promise<void>((resolve) => {
    onWatched = resolve;
  });
  await context.routeWebSocket(/\/socket\.io\//, (ws) => {
    if (offline) {
      // A close sent straight from the handler can get lost before the page's socket is set
      // up, and then Socket.IO waits out its 20 s connect timeout.
      setTimeout(() => void ws.close({ code: 1001, reason: 'offline' }), 250);
      return;
    }
    const server = ws.connectToServer();
    open.set(ws, server);
    server.onMessage((message) => {
      ws.send(message);
      // Only the ack of attempt:watch has a sessionState.
      if (String(message).includes('"sessionState"')) onWatched();
    });
    // With onClose handlers, each side's close is passed on by hand.
    ws.onClose(() => {
      open.delete(ws);
      void server.close();
    });
    server.onClose(() => {
      open.delete(ws);
      void ws.close();
    });
  });
  return {
    /**
     * Resolves once the exam's own socket is up (its attempt:watch is answered). The header says
     * "Saved" before that too, and a drop before the first connection is not "Offline" yet.
     */
    examConnected: () => watched,
    async goOffline() {
      offline = true;
      await context.setOffline(true);
      const sockets = [...open];
      open.clear();
      await Promise.all(sockets.flatMap(([ws, server]) => [ws.close(), server.close()]));
    },
    async goOnline() {
      offline = false;
      await context.setOffline(false);
    },
  };
}
