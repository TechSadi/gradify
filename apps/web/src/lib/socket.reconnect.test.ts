import { createServer, type Server } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// The real socket.io-client against a port that hangs up on everyone: reconnectNow() relies on
// how its Manager behaves while it waits out a backoff, which a fake can't prove.

const config = vi.hoisted(() => ({ SOCKET_URL: '' }));
vi.mock('@/config', () => config);
vi.mock('./auth/session', () => ({
  getSession: () => ({ accessToken: 'teacher-1' }),
  refreshSession: vi.fn(),
  clearSession: vi.fn(),
}));
vi.mock('@/features/join/studentApi', () => ({
  getStudentToken: () => null,
  refreshStudentToken: vi.fn(),
}));

let server: Server;
let attempts = 0;

beforeEach(async () => {
  attempts = 0;
  // The longest jitter: the first automatic retry comes after about 1.5 s.
  vi.spyOn(Math, 'random').mockReturnValue(0.99);
  server = createServer((connection) => {
    attempts += 1;
    connection.on('error', () => {});
    connection.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  config.SOCKET_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise((resolve) => server.close(resolve));
});

it('reconnectNow skips the backoff, and automatic retries go on after it', async () => {
  const { createSocket } = await import('./socket');
  const onFatal = vi.fn();
  const app = createSocket({ kind: 'teacher' }, { onFatal });
  try {
    await new Promise<void>((resolve) => {
      app.socket.once('connect_error', () => resolve());
    });
    expect(attempts).toBe(1);
    // connect() alone is ignored while the Manager waits.
    app.socket.connect();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(attempts).toBe(1);

    app.reconnectNow();
    await vi.waitFor(() => expect(attempts).toBe(2), { timeout: 900 });
    await vi.waitFor(() => expect(attempts).toBe(3), { timeout: 4_000 });
    expect(app.socket.active).toBe(true);
    expect(onFatal).not.toHaveBeenCalled();
  } finally {
    app.close();
  }
});
