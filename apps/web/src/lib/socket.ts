import {
  type Ack,
  type ClientEventAckData,
  type ClientEventName,
  type ClientEventPayload,
  type ClientToServerEvents,
  type ErrorCode,
  type ServerToClientEvents,
  SOCKET_ACK_TIMEOUT_MS,
} from '@gradify/shared';
import { io, type Socket } from 'socket.io-client';
import { SOCKET_URL } from '@/config';
import { getStudentToken, refreshStudentToken } from '@/features/join/studentApi';
import { ApiError, NetworkError } from './apiErrors';
import { clearSession, getSession, refreshSession } from './auth/session';

// The Socket.IO client (docs/SOCKET-EVENTS.md, Connecting and Acks). One socket per tab, made
// after sign-in or join. The handshake token is the only credential, read again on every
// (re)connect so a refreshed token is used straight away.

export type TypedSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export type SocketTarget = { kind: 'teacher' } | { kind: 'student'; sessionId: string };

/** Refusals that end this socket for good: the page must send the user elsewhere. */
export type SocketFatalCode = Extract<ErrorCode, 'UNAUTHENTICATED' | 'PARTICIPANT_REPLACED'>;

export interface SocketHandlers {
  /**
   * The socket has stopped and will not reconnect. UNAUTHENTICATED: a teacher is signed out
   * (already done here), a student goes back to /join. PARTICIPANT_REPLACED: "You continued on
   * another device. This tab is closed." Called at most once.
   */
  onFatal?(code: SocketFatalCode): void;
  /**
   * Too many open sockets for this identity. The connection shows as having trouble; the
   * socket tries again every SOCKET_RETRY_DELAY_MS, so closing other tabs fixes it.
   */
  onRateLimited?(): void;
}

export interface AppSocket {
  /** For listening to server events. Emit through emitWithAck. */
  readonly socket: TypedSocket;
  /**
   * Sends a client event and resolves with its ack, a refusal included (`{ ok: false, error }`).
   * Rejects with AckTimeoutError when no ack comes in time; answer:save and integrity:event
   * then go back to the offline queue, commands show "That didn't go through. Try again."
   */
  emitWithAck<E extends ClientEventName>(
    event: E,
    payload: ClientEventPayload<E>,
    timeoutMs?: number,
  ): Promise<Ack<ClientEventAckData[E]>>;
  /**
   * Tries to connect now instead of waiting for the next automatic attempt: the network is back,
   * the page is visible again, or the user pressed Retry now. Does nothing while connected or
   * once the socket has stopped for good.
   */
  reconnectNow(): void;
  /** Disconnects for good (leaving the page, signing out). */
  close(): void;
}

/** The ack didn't arrive in time. A NetworkError, so callers treat it as a lost connection. */
export class AckTimeoutError extends NetworkError {
  constructor(readonly event: ClientEventName) {
    super();
    this.name = 'AckTimeoutError';
  }
}

const RECONNECTION_DELAY_MAX_MS = 10_000;
/**
 * socket.io-client does not reconnect by itself after the server's middleware refuses the
 * handshake, so retries after RATE_LIMITED or an unreachable refresh wait this long.
 */
export const SOCKET_RETRY_DELAY_MS = RECONNECTION_DELAY_MAX_MS;

/**
 * reconnectNow() at most this often. Each call drops the attempt under way, so repeated taps on
 * a slow network would never let one finish. The backoff starts over too, so the next automatic
 * attempt is close anyway.
 */
export const RECONNECT_NOW_GAP_MS = 2_000;

/**
 * After the server closes a socket itself, wait this long, plus up to as much again at random.
 * A teacher's sockets are closed when their sessions end (sign out of all devices, password
 * change or reset). In the browser that changed the password the answer with the new cookie may
 * still be on its way: refreshing with the old cookie would sign that browser out.
 */
export const SERVER_CLOSE_WAIT_MS = 1_000;
/** Closed again within this time: wait SOCKET_RETRY_DELAY_MS instead, so it can't become a loop. */
const SERVER_CLOSE_REPEAT_MS = 60_000;

type RefreshOutcome = 'refreshed' | 'retry' | SocketFatalCode;

export function createSocket(target: SocketTarget, handlers: SocketHandlers = {}): AppSocket {
  const currentToken = (): string | null =>
    target.kind === 'teacher' ? getSession().accessToken : getStudentToken(target.sessionId);

  const socket: TypedSocket = io(SOCKET_URL, {
    auth: (cb) => cb({ token: currentToken() }),
    transports: ['websocket', 'polling'],
    reconnectionDelayMax: RECONNECTION_DELAY_MAX_MS,
    // Listeners first, then connect, so no early refusal is missed.
    autoConnect: false,
  });

  let closed = false;
  /** One refresh per expired token: set after a refresh, cleared by a successful connection. */
  let refreshed = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** A token refresh is under way; it connects (or schedules a retry) when it is done. */
  let refreshing = false;
  /** reconnectNow() was called meanwhile, so a failed refresh isn't followed by the long wait. */
  let retrySoon = false;
  let lastReconnectNow = -Infinity;
  /**
   * The server ended this teacher's session: the access token this tab had then. It would be
   * refused as UNAUTHENTICATED (a sign-out), so it is never sent again.
   */
  let ended: { token: string | null } | null = null;
  /** Waiting for that answer, which reconnectNow() must not cut short. */
  let settling = false;
  let lastServerClose = -Infinity;

  const stop = () => {
    closed = true;
    clearTimeout(retryTimer);
    socket.disconnect();
  };

  const fail = (code: SocketFatalCode) => {
    if (closed) return;
    stop();
    // Same as lib/api.ts after a second token error: the teacher is signed out.
    if (code === 'UNAUTHENTICATED' && target.kind === 'teacher') clearSession();
    handlers.onFatal?.(code);
  };

  const reconnect = () => {
    settling = false;
    if (closed) return;
    if (ended) {
      const token = currentToken();
      // Signed out in this tab meanwhile.
      if (token === null) return fail('UNAUTHENTICATED');
      if (token === ended.token) return void refreshAndConnect();
      // This tab changed the password, or a request has refreshed already.
      ended = null;
    }
    socket.connect();
  };

  const retryLater = (delayMs = SOCKET_RETRY_DELAY_MS) => {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(reconnect, delayMs);
  };

  const reconnectNow = () => {
    if (closed || socket.connected || settling) return;
    if (refreshing) {
      // Connecting with the old token now would be refused again and end in a sign-out.
      retrySoon = true;
      return;
    }
    const now = Date.now();
    if (now - lastReconnectNow < RECONNECT_NOW_GAP_MS) return;
    lastReconnectNow = now;
    clearTimeout(retryTimer);
    // connect() alone does nothing while Socket.IO waits out its backoff; disconnect() resets it.
    socket.disconnect();
    reconnect();
  };

  const refresh = async (): Promise<RefreshOutcome> => {
    try {
      if (target.kind === 'teacher') {
        return (await refreshSession()) === 'signedIn' ? 'refreshed' : 'UNAUTHENTICATED';
      }
      await refreshStudentToken(target.sessionId);
      return 'refreshed';
    } catch (error) {
      if (error instanceof ApiError && error.code === 'PARTICIPANT_REPLACED') return error.code;
      if (error instanceof ApiError && error.status === 401) return 'UNAUTHENTICATED';
      // Unreachable API, a 5xx or a 429: the token may still be refreshable later.
      return 'retry';
    }
  };

  const refreshAndConnect = async () => {
    refreshing = true;
    const outcome = await refresh();
    refreshing = false;
    const isSoon = retrySoon;
    retrySoon = false;
    // Closed meanwhile (the page was left): no timer to leave behind.
    if (closed) return;
    if (outcome === 'retry') return retryLater(isSoon ? RECONNECT_NOW_GAP_MS : undefined);
    if (outcome !== 'refreshed') return fail(outcome);
    refreshed = true;
    ended = null;
    reconnect();
  };

  const onTokenExpired = () => {
    if (refreshed) return fail('UNAUTHENTICATED');
    void refreshAndConnect();
  };

  socket.on('connect', () => {
    refreshed = false;
  });

  // Socket.IO reconnects by itself after a dropped connection (a deploy's restart included), but
  // not when the server closes the socket on purpose.
  socket.on('disconnect', (reason) => {
    if (closed || reason !== 'io server disconnect') return;
    const now = Date.now();
    const isRepeat = now - lastServerClose < SERVER_CLOSE_REPEAT_MS;
    lastServerClose = now;
    if (target.kind === 'teacher') {
      ended = { token: currentToken() };
      settling = true;
    }
    retryLater(isRepeat ? SOCKET_RETRY_DELAY_MS : SERVER_CLOSE_WAIT_MS * (1 + Math.random()));
  });

  socket.on('connect_error', (err: Error & { data?: { code?: unknown } }) => {
    if (closed) return;
    const code = err.data?.code;
    // No code: a transport error, which Socket.IO retries itself with backoff.
    if (typeof code !== 'string') return;
    switch (code) {
      case 'TOKEN_EXPIRED':
        onTokenExpired();
        return;
      case 'UNAUTHENTICATED':
      case 'PARTICIPANT_REPLACED':
        fail(code);
        return;
      case 'RATE_LIMITED':
        handlers.onRateLimited?.();
        retryLater();
        return;
      default:
        // Any other refusal (INTERNAL_ERROR): try again later rather than stay offline.
        retryLater();
    }
  });

  // The teacher let this student continue on another device; the server disconnects next.
  socket.on('participant:replaced', () => fail('PARTICIPANT_REPLACED'));

  socket.connect();

  return {
    socket,
    emitWithAck(event, payload, timeoutMs = SOCKET_ACK_TIMEOUT_MS) {
      type AckOf = Ack<ClientEventAckData[typeof event]>;
      // socket.io's mapped event types can't follow a generic event name, so this one call is
      // loosely typed; the signature above keeps every caller exact.
      const timed = socket.timeout(timeoutMs) as unknown as {
        emit(name: string, data: unknown, ack: (err: Error | null, response: AckOf) => void): void;
      };
      return new Promise<AckOf>((resolve, reject) => {
        timed.emit(event, payload, (err, response) => {
          if (err) reject(new AckTimeoutError(event));
          else resolve(response);
        });
      });
    },
    reconnectNow,
    close: stop,
  };
}
