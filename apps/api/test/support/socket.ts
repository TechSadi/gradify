import type { AddressInfo } from 'node:net';
import type {
  Ack,
  ClientEventAckData,
  ClientEventName,
  ClientToServerEvents,
  ErrorPayload,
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

function open(url: string, token: unknown): ClientSocket {
  const socket: ClientSocket = io(url, {
    auth: token === undefined ? {} : { token },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  opened.add(socket);
  return socket;
}

/** A connected socket; rejects with the handshake's `err.data` when it is refused. */
export function connectSocket(url: string, token?: unknown): Promise<ClientSocket> {
  const socket = open(url, token);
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
