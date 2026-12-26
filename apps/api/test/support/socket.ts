import type { AddressInfo } from 'node:net';
import type {
  Ack,
  ClientEventAckData,
  ClientEventName,
  ClientToServerEvents,
  ErrorPayload,
  ServerEventName,
  ServerEventPayloads,
  ServerToClientEvents,
} from '@gradify/shared';
import { io, type Socket } from 'socket.io-client';
import type { TestApp } from './app';

export type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const ACK_TIMEOUT_MS = 5_000;

/** Starts the test app on a free port of 127.0.0.1 and returns its URL. */
export async function listenTestApp(t: TestApp): Promise<string> {
  await t.app.listen(0, '127.0.0.1');
  const { port } = t.app.getHttpServer().address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

/** Every socket opened by connectSocket, so a test file can close them all. */
const opened = new Set<ClientSocket>();

function open(url: string, token: unknown, headers: Record<string, string> = {}): ClientSocket {
  const socket: ClientSocket = io(url, {
    auth: token === undefined ? {} : { token },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    extraHeaders: headers,
  });
  opened.add(socket);
  return socket;
}

/**
 * A connected socket; rejects with the handshake's `err.data` when it is refused. `headers` of
 * the handshake, to look like another browser (User-Agent) or network (X-Forwarded-For).
 */
export function connectSocket(
  url: string,
  token?: unknown,
  headers?: Record<string, string>,
): Promise<ClientSocket> {
  const socket = open(url, token, headers);
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (error) => {
      socket.close();
      reject((error as Error & { data?: ErrorPayload }).data ?? error);
    });
  });
}

/** The `err.data` of a refused handshake. Fails if the socket connects. */
export async function handshakeError(url: string, token?: unknown): Promise<ErrorPayload> {
  try {
    const socket = await connectSocket(url, token);
    socket.close();
  } catch (error) {
    return error as ErrorPayload;
  }
  throw new Error('The handshake was accepted');
}

/** Emits with an ack and waits for it. `payload` is unknown, so tests can send invalid ones. */
export function emitAck<E extends ClientEventName>(
  socket: ClientSocket,
  event: E,
  payload: unknown,
): Promise<Ack<ClientEventAckData[E]>> {
  const timed = socket.timeout(ACK_TIMEOUT_MS) as unknown as {
    emitWithAck(event: E, payload: unknown): Promise<Ack<ClientEventAckData[E]>>;
  };
  return timed.emitWithAck(event, payload);
}

/** Closes every socket opened so far. */
export function closeSockets(): void {
  for (const socket of opened) socket.close();
  opened.clear();
}

type ServerPayload<E extends ServerEventName> = ServerEventPayloads[E];

/** Every `event` the socket receives from now on. */
export function record<E extends ServerEventName>(
  socket: ClientSocket,
  event: E,
): ServerPayload<E>[] {
  const received: ServerPayload<E>[] = [];
  (socket.on as (event: string, listener: (payload: ServerPayload<E>) => void) => void)(
    event,
    (payload) => received.push(payload),
  );
  return received;
}

/** The first `event` matching `match`, or a rejection after `timeoutMs`. */
export function waitFor<E extends ServerEventName>(
  socket: ClientSocket,
  event: E,
  match: (payload: ServerPayload<E>) => boolean = () => true,
  timeoutMs = 5_000,
): Promise<ServerPayload<E>> {
  return new Promise((resolve, reject) => {
    const on = socket.on as (event: string, listener: (payload: ServerPayload<E>) => void) => void;
    const off = socket.off as (
      event: string,
      listener: (payload: ServerPayload<E>) => void,
    ) => void;
    const listener = (payload: ServerPayload<E>) => {
      if (!match(payload)) return;
      clearTimeout(timer);
      off.call(socket, event, listener);
      resolve(payload);
    };
    const timer = setTimeout(() => {
      off.call(socket, event, listener);
      reject(new Error(`No matching ${event} within ${timeoutMs} ms`));
    }, timeoutMs);
    on.call(socket, event, listener);
  });
}
