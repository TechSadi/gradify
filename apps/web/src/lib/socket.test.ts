import { SOCKET_ACK_TIMEOUT_MS } from '@gradify/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError } from './apiErrors';

// A stand-in for socket.io-client: records the options and lets each test fire events.
type Listener = (...args: unknown[]) => void;
type AckCallback = (err: Error | null, response?: unknown) => void;

class FakeSocket {
  active = false;
  connected = false;
  listeners = new Map<string, Listener[]>();
  connect = vi.fn(() => {
    this.active = true;
    return this;
  });
  disconnect = vi.fn(() => {
    this.active = false;
    return this;
  });
  sent: { event: string; payload: unknown; timeoutMs: number; ack: AckCallback }[] = [];
  timeout = vi.fn((timeoutMs: number) => ({
    emit: (event: string, payload: unknown, ack: AckCallback) => {
      this.sent.push({ event, payload, timeoutMs, ack });
    },
  }));
  on(event: string, listener: Listener) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    return this;
  }
  fire(event: string, ...args: unknown[]) {
    for (const listener of this.listeners.get(event) ?? []) listener(...args);
  }
  /** A handshake the server's middleware refused: socket.io-client then stays disconnected. */
  refuse(code: string) {
    this.active = false;
    this.fire('connect_error', Object.assign(new Error(code), { data: { code, message: code } }));
  }
  accept() {
    this.connected = true;
    this.fire('connect');
  }
  /** The server closed this socket: socket.io-client doesn't reconnect after that by itself. */
  closedByServer() {
    this.active = false;
    this.connected = false;
    this.fire('disconnect', 'io server disconnect');
  }
}

interface IoOptions {
  auth: (cb: (data: { token: string | null }) => void) => void;
  transports: string[];
  reconnectionDelayMax: number;
  autoConnect: boolean;
}

const mocks = vi.hoisted(() => ({
  io: vi.fn(),
  getSession: vi.fn(),
  refreshSession: vi.fn(),
  clearSession: vi.fn(),
  getStudentToken: vi.fn(),
  refreshStudentToken: vi.fn(),
}));

vi.mock('socket.io-client', () => ({ io: mocks.io }));
vi.mock('./auth/session', () => ({
  getSession: mocks.getSession,
  refreshSession: mocks.refreshSession,
  clearSession: mocks.clearSession,
}));
vi.mock('@/features/join/studentApi', () => ({
  getStudentToken: mocks.getStudentToken,
  refreshStudentToken: mocks.refreshStudentToken,
}));

const {
  createSocket,
  AckTimeoutError,
  RECONNECT_NOW_GAP_MS,
  SERVER_CLOSE_WAIT_MS,
  SOCKET_RETRY_DELAY_MS,
} = await import('./socket');

let fake: FakeSocket;
const optionsOf = () => mocks.io.mock.calls[0]?.[1] as IoOptions;
const tokenSent = () => {
  let token: string | null | undefined;
  optionsOf().auth((data) => {
    token = data.token;
  });
  return token;
};
/** Lets the refresh promise and the code after it run. */
const settle = () => vi.advanceTimersByTimeAsync(0);

const ATTEMPT_ID = '6f1c1e5c-2b8a-4c39-9b1e-0b8f3b1c9a10';
const SESSION_ID = '0c3c8b0e-4f43-4a5a-8f62-5a1c2f6d7e81';

beforeEach(() => {
  vi.useFakeTimers();
  fake = new FakeSocket();
  mocks.io.mockReturnValue(fake);
  mocks.getSession.mockReturnValue({ accessToken: 'teacher-1', user: null, signedOutTo: null });
  mocks.getStudentToken.mockReturnValue('student-1');
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('createSocket', () => {
  it('connects to SOCKET_URL with the documented options, after its listeners are in place', () => {
    createSocket({ kind: 'teacher' });

    expect(mocks.io).toHaveBeenCalledWith('http://localhost:4000', expect.any(Object));
    expect(optionsOf()).toMatchObject({
      transports: ['websocket', 'polling'],
      reconnectionDelayMax: 10_000,
      autoConnect: false,
    });
    expect(fake.listeners.has('connect_error')).toBe(true);
    expect(fake.connect).toHaveBeenCalledTimes(1);
  });

  it('reads a fresh teacher token on every (re)connect', () => {
    createSocket({ kind: 'teacher' });
    expect(tokenSent()).toBe('teacher-1');

    mocks.getSession.mockReturnValue({ accessToken: 'teacher-2', user: null, signedOutTo: null });
    expect(tokenSent()).toBe('teacher-2');
  });

  it("reads a fresh student token for the student's session on every (re)connect", () => {
    createSocket({ kind: 'student', sessionId: SESSION_ID });
    expect(tokenSent()).toBe('student-1');
    expect(mocks.getStudentToken).toHaveBeenCalledWith(SESSION_ID);

    mocks.getStudentToken.mockReturnValue('student-2');
    expect(tokenSent()).toBe('student-2');
  });

  it('leaves transport errors to the normal automatic reconnection', async () => {
    const onFatal = vi.fn();
    createSocket({ kind: 'teacher' }, { onFatal });
    fake.active = true;

    fake.fire('connect_error', new Error('xhr poll error'));
    await vi.advanceTimersByTimeAsync(SOCKET_RETRY_DELAY_MS * 2);

    expect(mocks.refreshSession).not.toHaveBeenCalled();
    expect(fake.connect).toHaveBeenCalledTimes(1);
    expect(fake.disconnect).not.toHaveBeenCalled();
    expect(onFatal).not.toHaveBeenCalled();
  });
});

describe('expired tokens', () => {
  it('refreshes the teacher once on TOKEN_EXPIRED, then connects again', async () => {
    mocks.refreshSession.mockResolvedValue('signedIn');
    createSocket({ kind: 'teacher' });

    fake.refuse('TOKEN_EXPIRED');
    await settle();

    expect(mocks.refreshSession).toHaveBeenCalledTimes(1);
    expect(fake.connect).toHaveBeenCalledTimes(2);
  });

  it('refreshes the student token for its session on TOKEN_EXPIRED, then connects again', async () => {
    mocks.refreshStudentToken.mockResolvedValue('student-2');
    createSocket({ kind: 'student', sessionId: SESSION_ID });

    fake.refuse('TOKEN_EXPIRED');
    await settle();

    expect(mocks.refreshStudentToken).toHaveBeenCalledWith(SESSION_ID);
    expect(fake.connect).toHaveBeenCalledTimes(2);
  });

  it('treats a second TOKEN_EXPIRED right after the refresh as UNAUTHENTICATED', async () => {
    mocks.refreshSession.mockResolvedValue('signedIn');
    const onFatal = vi.fn();
    createSocket({ kind: 'teacher' }, { onFatal });

    fake.refuse('TOKEN_EXPIRED');
    await settle();
    fake.refuse('TOKEN_EXPIRED');
    await settle();

    expect(mocks.refreshSession).toHaveBeenCalledTimes(1);
    expect(fake.connect).toHaveBeenCalledTimes(2);
    expect(fake.disconnect).toHaveBeenCalled();
    expect(onFatal).toHaveBeenCalledExactlyOnceWith('UNAUTHENTICATED');
    expect(mocks.clearSession).toHaveBeenCalled();
  });

  it('refreshes again for a token that expires after a successful connection', async () => {
    mocks.refreshSession.mockResolvedValue('signedIn');
    const onFatal = vi.fn();
    createSocket({ kind: 'teacher' }, { onFatal });

    fake.refuse('TOKEN_EXPIRED');
    await settle();
    fake.fire('connect');
    fake.refuse('TOKEN_EXPIRED');
    await settle();

    expect(mocks.refreshSession).toHaveBeenCalledTimes(2);
    expect(fake.connect).toHaveBeenCalledTimes(3);
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('gives up as UNAUTHENTICATED when the teacher refresh signs out', async () => {
    mocks.refreshSession.mockResolvedValue('signedOut');
    const onFatal = vi.fn();
    createSocket({ kind: 'teacher' }, { onFatal });

    fake.refuse('TOKEN_EXPIRED');
    await settle();

    expect(fake.connect).toHaveBeenCalledTimes(1);
    expect(onFatal).toHaveBeenCalledExactlyOnceWith('UNAUTHENTICATED');
  });

  it('gives up as UNAUTHENTICATED when the student refresh is refused', async () => {
    mocks.refreshStudentToken.mockRejectedValue(new ApiError('UNAUTHENTICATED', 'Sign in', 401));
    const onFatal = vi.fn();
    createSocket({ kind: 'student', sessionId: SESSION_ID }, { onFatal });

    fake.refuse('TOKEN_EXPIRED');
    await settle();

    expect(fake.connect).toHaveBeenCalledTimes(1);
    expect(onFatal).toHaveBeenCalledExactlyOnceWith('UNAUTHENTICATED');
    expect(mocks.clearSession).not.toHaveBeenCalled();
  });

  it('passes on PARTICIPANT_REPLACED from the student refresh', async () => {
    mocks.refreshStudentToken.mockRejectedValue(
      new ApiError('PARTICIPANT_REPLACED', 'Replaced', 403),
    );
    const onFatal = vi.fn();
    createSocket({ kind: 'student', sessionId: SESSION_ID }, { onFatal });

    fake.refuse('TOKEN_EXPIRED');
    await settle();

    expect(onFatal).toHaveBeenCalledExactlyOnceWith('PARTICIPANT_REPLACED');
  });

  it('tries the refresh again later when the API cannot be reached', async () => {
    mocks.refreshSession
      .mockRejectedValueOnce(new NetworkError())
      .mockResolvedValueOnce('signedIn');
    const onFatal = vi.fn();
    createSocket({ kind: 'teacher' }, { onFatal });

    fake.refuse('TOKEN_EXPIRED');
    await settle();
    expect(fake.connect).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(SOCKET_RETRY_DELAY_MS);
    expect(fake.connect).toHaveBeenCalledTimes(2);
    fake.refuse('TOKEN_EXPIRED');
    await settle();

    expect(mocks.refreshSession).toHaveBeenCalledTimes(2);
    expect(fake.connect).toHaveBeenCalledTimes(3);
    expect(onFatal).not.toHaveBeenCalled();
  });
});

describe('fatal refusals', () => {
  it.each(['PARTICIPANT_REPLACED', 'UNAUTHENTICATED'] as const)(
    'stops reconnecting and reports %s',
    async (code) => {
      const onFatal = vi.fn();
      createSocket({ kind: 'student', sessionId: SESSION_ID }, { onFatal });

      fake.refuse(code);
      await vi.advanceTimersByTimeAsync(SOCKET_RETRY_DELAY_MS * 3);

      expect(fake.connect).toHaveBeenCalledTimes(1);
      expect(fake.disconnect).toHaveBeenCalled();
      expect(mocks.refreshStudentToken).not.toHaveBeenCalled();
      expect(onFatal).toHaveBeenCalledExactlyOnceWith(code);
    },
  );

  it('closes and reports when the server says this participant moved to another device', () => {
    const onFatal = vi.fn();
    createSocket({ kind: 'student', sessionId: SESSION_ID }, { onFatal });

    fake.fire('participant:replaced', {});

    expect(fake.disconnect).toHaveBeenCalled();
    expect(onFatal).toHaveBeenCalledExactlyOnceWith('PARTICIPANT_REPLACED');
  });

  it('reports only the first fatal refusal', async () => {
    const onFatal = vi.fn();
    createSocket({ kind: 'student', sessionId: SESSION_ID }, { onFatal });

    fake.refuse('PARTICIPANT_REPLACED');
    fake.fire('participant:replaced', {});
    await settle();

    expect(onFatal).toHaveBeenCalledExactlyOnceWith('PARTICIPANT_REPLACED');
  });
});

describe('too many sockets', () => {
  it('reports RATE_LIMITED and tries again after the longest reconnection delay', async () => {
    const onRateLimited = vi.fn();
    const onFatal = vi.fn();
    createSocket({ kind: 'teacher' }, { onFatal, onRateLimited });

    fake.refuse('RATE_LIMITED');
    expect(onRateLimited).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(SOCKET_RETRY_DELAY_MS - 1);
    expect(fake.connect).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.connect).toHaveBeenCalledTimes(2);
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('does not try again once closed', async () => {
    const socket = createSocket({ kind: 'teacher' });

    fake.refuse('RATE_LIMITED');
    socket.close();
    await vi.advanceTimersByTimeAsync(SOCKET_RETRY_DELAY_MS * 2);

    expect(fake.connect).toHaveBeenCalledTimes(1);
    expect(fake.disconnect).toHaveBeenCalled();
  });
});

describe('reconnectNow', () => {
  it('starts a new attempt at once, without stopping the socket for good', async () => {
    const onFatal = vi.fn();
    const app = createSocket({ kind: 'teacher' }, { onFatal });
    fake.fire('connect_error', new Error('websocket error'));

    app.reconnectNow();
    // disconnect() first: connect() alone is ignored while Socket.IO waits out its backoff.
    expect(fake.disconnect).toHaveBeenCalledTimes(1);
    expect(fake.connect).toHaveBeenCalledTimes(2);
    expect(fake.disconnect.mock.invocationCallOrder[0]).toBeLessThan(
      fake.connect.mock.invocationCallOrder[1]!,
    );
    expect(onFatal).not.toHaveBeenCalled();

    // Still alive: a later refusal is retried as usual.
    fake.refuse('RATE_LIMITED');
    await vi.advanceTimersByTimeAsync(SOCKET_RETRY_DELAY_MS);
    expect(fake.connect).toHaveBeenCalledTimes(3);
  });

  it('replaces the retry that was waiting', async () => {
    const app = createSocket({ kind: 'teacher' });
    fake.refuse('RATE_LIMITED');
    app.reconnectNow();
    expect(fake.connect).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(SOCKET_RETRY_DELAY_MS * 2);
    expect(fake.connect).toHaveBeenCalledTimes(2);
  });

  it('does nothing while connected', () => {
    const app = createSocket({ kind: 'teacher' });
    fake.connected = true;
    app.reconnectNow();
    expect(fake.connect).toHaveBeenCalledTimes(1);
    expect(fake.disconnect).not.toHaveBeenCalled();
  });

  it.each(['closed', 'refused for good'])('does nothing once %s', (how) => {
    const app = createSocket({ kind: 'student', sessionId: SESSION_ID });
    if (how === 'closed') app.close();
    else fake.refuse('PARTICIPANT_REPLACED');
    app.reconnectNow();
    expect(fake.connect).toHaveBeenCalledTimes(1);
  });

  it('lets an attempt run for 2 s before another call drops it', async () => {
    const app = createSocket({ kind: 'teacher' });
    app.reconnectNow();
    app.reconnectNow();
    expect(fake.connect).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(RECONNECT_NOW_GAP_MS);
    app.reconnectNow();
    expect(fake.connect).toHaveBeenCalledTimes(3);
  });

  it('waits for a token refresh under way instead of using the old token', async () => {
    let done: (token: string) => void = () => {};
    mocks.refreshStudentToken.mockReturnValue(new Promise((resolve) => (done = resolve)));
    const onFatal = vi.fn();
    const app = createSocket({ kind: 'student', sessionId: SESSION_ID }, { onFatal });
    fake.refuse('TOKEN_EXPIRED');
    app.reconnectNow();
    expect(fake.connect).toHaveBeenCalledTimes(1);
    done('student-2');
    await settle();
    expect(fake.connect).toHaveBeenCalledTimes(2);
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('retries soon, not after 10 s, when that refresh could not reach the API', async () => {
    let fail: (error: Error) => void = () => {};
    mocks.refreshStudentToken.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    const app = createSocket({ kind: 'student', sessionId: SESSION_ID });
    fake.refuse('TOKEN_EXPIRED');
    app.reconnectNow();
    fail(new NetworkError());
    await settle();
    await vi.advanceTimersByTimeAsync(RECONNECT_NOW_GAP_MS);
    expect(fake.connect).toHaveBeenCalledTimes(2);
  });
});

describe('closed by the server', () => {
  /** The longest wait before the socket does something about it: the wait and its jitter. */
  const LONGEST_WAIT_MS = SERVER_CLOSE_WAIT_MS * 2;
  const teacherToken = (accessToken: string | null) =>
    mocks.getSession.mockReturnValue({ accessToken, user: null, signedOutTo: null });

  function connected(target: Parameters<typeof createSocket>[0] = { kind: 'teacher' }) {
    const onFatal = vi.fn();
    const app = createSocket(target, { onFatal });
    fake.accept();
    return { app, onFatal };
  }

  it('waits, then refreshes the teacher once and connects: another tab of the browser', async () => {
    mocks.refreshSession.mockResolvedValue('signedIn');
    const { onFatal } = connected();

    fake.closedByServer();
    await vi.advanceTimersByTimeAsync(SERVER_CLOSE_WAIT_MS - 1);
    expect(mocks.refreshSession).not.toHaveBeenCalled();
    expect(fake.connect).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(LONGEST_WAIT_MS);
    expect(mocks.refreshSession).toHaveBeenCalledTimes(1);
    expect(fake.connect).toHaveBeenCalledTimes(2);

    fake.accept();
    await vi.advanceTimersByTimeAsync(SOCKET_RETRY_DELAY_MS * 3);
    expect(mocks.refreshSession).toHaveBeenCalledTimes(1);
    expect(fake.connect).toHaveBeenCalledTimes(2);
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('keeps the tab that changed the password signed in, with the token it got', async () => {
    const { onFatal } = connected();

    fake.closedByServer();
    // The answer to the password change arrives after the socket was closed.
    teacherToken('teacher-2');
    await vi.advanceTimersByTimeAsync(LONGEST_WAIT_MS);

    expect(mocks.refreshSession).not.toHaveBeenCalled();
    expect(fake.connect).toHaveBeenCalledTimes(2);
    expect(tokenSent()).toBe('teacher-2');
    expect(onFatal).not.toHaveBeenCalled();
    expect(mocks.clearSession).not.toHaveBeenCalled();
  });

  it('signs the teacher out when the refresh is refused: every other device', async () => {
    mocks.refreshSession.mockResolvedValue('signedOut');
    const { onFatal } = connected();

    fake.closedByServer();
    await vi.advanceTimersByTimeAsync(SOCKET_RETRY_DELAY_MS * 3);

    expect(mocks.refreshSession).toHaveBeenCalledTimes(1);
    expect(fake.connect).toHaveBeenCalledTimes(1);
    expect(mocks.clearSession).toHaveBeenCalled();
    expect(onFatal).toHaveBeenCalledExactlyOnceWith('UNAUTHENTICATED');
  });

  it('stops without a request when this tab has already signed out', async () => {
    const { onFatal } = connected();
    fake.closedByServer();
    teacherToken(null);
    await vi.advanceTimersByTimeAsync(LONGEST_WAIT_MS);

    expect(mocks.refreshSession).not.toHaveBeenCalled();
    expect(fake.connect).toHaveBeenCalledTimes(1);
    expect(onFatal).toHaveBeenCalledExactlyOnceWith('UNAUTHENTICATED');
  });

  it('refreshes again later, never sending the ended token, when the API is unreachable', async () => {
    mocks.refreshSession
      .mockRejectedValueOnce(new NetworkError())
      .mockResolvedValueOnce('signedIn');
    const { onFatal } = connected();

    fake.closedByServer();
    await vi.advanceTimersByTimeAsync(LONGEST_WAIT_MS);
    expect(mocks.refreshSession).toHaveBeenCalledTimes(1);
    expect(fake.connect).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(SOCKET_RETRY_DELAY_MS);
    expect(mocks.refreshSession).toHaveBeenCalledTimes(2);
    expect(fake.connect).toHaveBeenCalledTimes(2);
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('reconnectNow neither cuts the wait short nor sends the ended token', async () => {
    mocks.refreshSession
      .mockRejectedValueOnce(new NetworkError())
      .mockResolvedValueOnce('signedIn');
    const { app } = connected();

    fake.closedByServer();
    app.reconnectNow();
    await settle();
    expect(mocks.refreshSession).not.toHaveBeenCalled();
    expect(fake.connect).toHaveBeenCalledTimes(1);

    // After the failed refresh it does skip the long wait, with a refresh first.
    await vi.advanceTimersByTimeAsync(LONGEST_WAIT_MS);
    app.reconnectNow();
    await settle();
    expect(mocks.refreshSession).toHaveBeenCalledTimes(2);
    expect(fake.connect).toHaveBeenCalledTimes(2);
  });

  it('slows down when the server closes it again soon after', async () => {
    mocks.refreshSession.mockResolvedValue('signedIn');
    connected();
    fake.closedByServer();
    await vi.advanceTimersByTimeAsync(LONGEST_WAIT_MS);
    fake.accept();

    fake.closedByServer();
    await vi.advanceTimersByTimeAsync(SOCKET_RETRY_DELAY_MS - 1);
    expect(mocks.refreshSession).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.refreshSession).toHaveBeenCalledTimes(2);
  });

  it('does nothing more once the page has left', async () => {
    const { app } = connected();
    fake.closedByServer();
    app.close();
    await vi.advanceTimersByTimeAsync(SOCKET_RETRY_DELAY_MS * 2);
    expect(mocks.refreshSession).not.toHaveBeenCalled();
    expect(fake.connect).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves a dropped connection, such as a deploy, to the automatic reconnection', async () => {
    connected();
    fake.connected = false;
    fake.fire('disconnect', 'transport close');
    await vi.advanceTimersByTimeAsync(SOCKET_RETRY_DELAY_MS * 2);
    expect(mocks.refreshSession).not.toHaveBeenCalled();
    expect(fake.connect).toHaveBeenCalledTimes(1);
  });

  it('connects a student again, without a refresh', async () => {
    const { onFatal } = connected({ kind: 'student', sessionId: SESSION_ID });
    fake.closedByServer();
    await vi.advanceTimersByTimeAsync(LONGEST_WAIT_MS);
    expect(fake.connect).toHaveBeenCalledTimes(2);
    expect(mocks.refreshStudentToken).not.toHaveBeenCalled();
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('stays closed for a student who continued on another device', async () => {
    const { app, onFatal } = connected({ kind: 'student', sessionId: SESSION_ID });
    fake.fire('participant:replaced', {});
    fake.closedByServer();
    app.reconnectNow();
    await vi.advanceTimersByTimeAsync(SOCKET_RETRY_DELAY_MS * 3);
    expect(fake.connect).toHaveBeenCalledTimes(1);
    expect(onFatal).toHaveBeenCalledExactlyOnceWith('PARTICIPANT_REPLACED');
  });
});

describe('emitWithAck', () => {
  it('sends the payload and passes the ack through, waiting 8 s by default', async () => {
    const socket = createSocket({ kind: 'student', sessionId: SESSION_ID });
    const payload = { attemptId: ATTEMPT_ID };

    const result = socket.emitWithAck('attempt:watch', payload);
    const sent = fake.sent[0];
    expect(sent).toMatchObject({
      event: 'attempt:watch',
      payload,
      timeoutMs: SOCKET_ACK_TIMEOUT_MS,
    });
    const ack = {
      ok: true,
      data: { status: 'in_progress', deadlineAt: 1_000, serverNow: 500, sessionState: 'open' },
    };
    sent?.ack(null, ack);

    await expect(result).resolves.toEqual(ack);
  });

  it('passes a refusal through as a typed ack, without throwing', async () => {
    const socket = createSocket({ kind: 'student', sessionId: SESSION_ID });

    const result = socket.emitWithAck('clock:ping', { clientSentAt: 1 }, 2_000);
    expect(fake.timeout).toHaveBeenCalledWith(2_000);
    const refusal = { ok: false, error: { code: 'RATE_LIMITED', message: 'Wait' } };
    fake.sent[0]?.ack(null, refusal);

    const ack = await result;
    expect(ack).toEqual(refusal);
    // Narrowing works on the result type.
    if (!ack.ok) expect(ack.error.code).toBe('RATE_LIMITED');
  });

  it('rejects with AckTimeoutError, a NetworkError, when no ack arrives in time', async () => {
    const socket = createSocket({ kind: 'student', sessionId: SESSION_ID });

    const result = socket.emitWithAck('clock:ping', { clientSentAt: 1 });
    fake.sent[0]?.ack(new Error('operation has timed out'));

    const failure = await result.catch((caught: unknown) => caught);
    expect(failure).toBeInstanceOf(AckTimeoutError);
    expect(failure).toBeInstanceOf(NetworkError);
    expect(failure).toMatchObject({ name: 'AckTimeoutError', event: 'clock:ping' });
  });
});
