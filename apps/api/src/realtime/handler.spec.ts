import { ERROR_MESSAGES } from '@gradify/shared';
import { AppError } from '../common/errors/appError';
import { reportError } from '../lib/sentry';
import { bindHandler, defineHandler, type HandlerDeps } from './handler';
import type { AppSocket, SocketIdentity } from './types';

jest.mock('../lib/sentry', () => ({ reportError: jest.fn() }));

const STUDENT: SocketIdentity = { kind: 'student', participantId: 'p1', sessionId: 's1' };
const TEACHER: SocketIdentity = { kind: 'teacher', userId: 'u1' };
const ATTEMPT_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a50';

type Listener = (...args: unknown[]) => void;

function setup(identity: SocketIdentity = STUDENT, allowed = true) {
  const listeners = new Map<string, Listener>();
  const socket = {
    data: identity,
    on: (event: string, listener: Listener) => listeners.set(event, listener),
  } as unknown as AppSocket;
  const hit = jest.fn().mockResolvedValue({ allowed, count: 1, retryAfterMs: allowed ? 0 : 900 });
  const error = jest.fn();
  const deps = { limiter: { hit }, logger: { error } } as unknown as HandlerDeps;
  /** Emits like socket.io-client does and resolves with the ack. */
  const emit = (event: string, ...args: unknown[]) =>
    new Promise<unknown>((resolve) => {
      const listener = listeners.get(event);
      if (!listener) throw new Error(`No listener for ${event}`);
      listener(...args, resolve);
    });
  return { socket, deps, hit, error, emit, listeners };
}

const watch = (run: jest.Mock, kinds: SocketIdentity['kind'][] = ['student']) =>
  defineHandler('attempt:watch', { kinds }, run);

const DATA = { status: 'in_progress', deadlineAt: 1, serverNow: 2, sessionState: 'open' };

describe('socket handler pipeline', () => {
  beforeEach(() => jest.mocked(reportError).mockClear());

  it('rate limits, validates, runs the handler and acks its data', async () => {
    const { socket, deps, hit, emit } = setup();
    const run = jest.fn().mockResolvedValue(DATA);
    bindHandler(socket, watch(run), deps);

    const ack = await emit('attempt:watch', { attemptId: ATTEMPT_ID });

    expect(ack).toEqual({ ok: true, data: DATA });
    expect(hit).toHaveBeenCalledWith('attempt:watch', 'participant:p1');
    expect(run).toHaveBeenCalledWith(
      { attemptId: ATTEMPT_ID },
      expect.objectContaining({ identity: STUDENT, socket }),
    );
  });

  it('applies the rate limit before validation', async () => {
    const { socket, deps, emit } = setup(STUDENT, false);
    const run = jest.fn();
    bindHandler(socket, watch(run), deps);

    const ack = await emit('attempt:watch', { nonsense: true });

    expect(ack).toEqual({
      ok: false,
      error: { code: 'RATE_LIMITED', message: ERROR_MESSAGES.RATE_LIMITED },
    });
    expect(run).not.toHaveBeenCalled();
  });

  it('refuses an invalid payload, naming the first problem', async () => {
    const { socket, deps, emit } = setup();
    const run = jest.fn();
    bindHandler(socket, watch(run), deps);

    const ack = (await emit('attempt:watch', { attemptId: 'nope' })) as {
      ok: false;
      error: { code: string; message: string };
    };

    expect(ack.ok).toBe(false);
    expect(ack.error.code).toBe('VALIDATION_ERROR');
    expect(ack.error.message).toMatch(/^attemptId: /);
    expect(run).not.toHaveBeenCalled();
  });

  it('refuses unknown fields and a missing payload', async () => {
    const { socket, deps, emit } = setup();
    const run = jest.fn();
    bindHandler(socket, watch(run), deps);

    const extra = await emit('attempt:watch', { attemptId: ATTEMPT_ID, participantId: 'p2' });
    const missing = await emit('attempt:watch');

    expect(extra).toEqual(expect.objectContaining({ ok: false }));
    expect(missing).toEqual(expect.objectContaining({ ok: false }));
    expect(run).not.toHaveBeenCalled();
  });

  it('validates before checking the kind of identity', async () => {
    const { socket, deps, emit } = setup(TEACHER);
    bindHandler(socket, watch(jest.fn()), deps);

    const invalid = await emit('attempt:watch', {});
    const valid = await emit('attempt:watch', { attemptId: ATTEMPT_ID });

    expect(invalid).toEqual(
      expect.objectContaining({ error: expect.objectContaining({ code: 'VALIDATION_ERROR' }) }),
    );
    expect(valid).toEqual({
      ok: false,
      error: { code: 'FORBIDDEN', message: ERROR_MESSAGES.FORBIDDEN },
    });
  });

  it('counts a teacher by user id', async () => {
    const { socket, deps, hit, emit } = setup(TEACHER);
    bindHandler(socket, defineHandler('clock:ping', { kinds: ['teacher'] }, jest.fn()), deps);

    await emit('clock:ping', { clientSentAt: 1 });

    expect(hit).toHaveBeenCalledWith('clock:ping', 'teacher:u1');
  });

  it('acks an AppError with its code and message', async () => {
    const { socket, deps, emit, error } = setup();
    bindHandler(socket, watch(jest.fn().mockRejectedValue(new AppError('NOT_FOUND'))), deps);

    const ack = await emit('attempt:watch', { attemptId: ATTEMPT_ID });

    expect(ack).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: ERROR_MESSAGES.NOT_FOUND },
    });
    expect(error).not.toHaveBeenCalled();
    expect(reportError).not.toHaveBeenCalled();
  });

  it('passes on the details of an AppError', async () => {
    const { socket, deps, emit } = setup();
    const failure = new AppError('EXAM_NOT_OPEN', { details: { opensAt: null } });
    bindHandler(socket, watch(jest.fn().mockRejectedValue(failure)), deps);

    const ack = await emit('attempt:watch', { attemptId: ATTEMPT_ID });

    expect(ack).toEqual({
      ok: false,
      error: {
        code: 'EXAM_NOT_OPEN',
        message: ERROR_MESSAGES.EXAM_NOT_OPEN,
        details: { opensAt: null },
      },
    });
  });

  it('hides any other error behind INTERNAL_ERROR, and logs and reports it', async () => {
    const { socket, deps, emit, error } = setup();
    const failure = new Error('connection refused at 10.0.0.1');
    bindHandler(socket, watch(jest.fn().mockRejectedValue(failure)), deps);

    const ack = await emit('attempt:watch', { attemptId: ATTEMPT_ID });

    expect(ack).toEqual({
      ok: false,
      error: { code: 'INTERNAL_ERROR', message: 'Something went wrong.' },
    });
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ err: failure, event: 'attempt:watch' }),
      expect.any(String),
    );
    expect(reportError).toHaveBeenCalledWith(failure, {
      method: 'socket',
      route: 'attempt:watch',
      userId: 'participant:p1',
    });
  });

  it('runs a handler that was sent without an ack callback', async () => {
    const { socket, deps, listeners } = setup();
    const run = jest.fn().mockResolvedValue(DATA);
    bindHandler(socket, watch(run), deps);

    listeners.get('attempt:watch')?.({ attemptId: ATTEMPT_ID });
    await new Promise((resolve) => setImmediate(resolve));

    expect(run).toHaveBeenCalled();
  });

  it('lets a shutdown wait for a running handler and its ack', async () => {
    const { socket, deps, listeners } = setup();
    const running: Promise<void>[] = [];
    let finish: (data: unknown) => void = () => undefined;
    const run = jest.fn(() => new Promise((resolve) => (finish = resolve)));
    bindHandler(socket, watch(run), { ...deps, track: (promise) => running.push(promise) });
    const ack = jest.fn();

    listeners.get('attempt:watch')?.({ attemptId: ATTEMPT_ID }, ack);
    await new Promise((resolve) => setImmediate(resolve));
    expect(running).toHaveLength(1);
    expect(ack).not.toHaveBeenCalled();
    finish(DATA);
    await running[0];

    expect(ack).toHaveBeenCalledWith({ ok: true, data: DATA });
  });

  it('drops an event without an ack once the server is shutting down', async () => {
    const { socket, deps, hit, listeners } = setup();
    const run = jest.fn();
    bindHandler(socket, watch(run), { ...deps, accepts: () => false });
    const ack = jest.fn();

    listeners.get('attempt:watch')?.({ attemptId: ATTEMPT_ID }, ack);
    await new Promise((resolve) => setImmediate(resolve));

    expect(hit).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    expect(ack).not.toHaveBeenCalled();
  });

  it('treats an ack callback sent as the only argument as a missing payload', async () => {
    const { socket, deps, emit } = setup();
    bindHandler(socket, defineHandler('clock:ping', { kinds: ['student'] }, jest.fn()), deps);

    const ack = await emit('clock:ping');

    expect(ack).toEqual(
      expect.objectContaining({ error: expect.objectContaining({ code: 'VALIDATION_ERROR' }) }),
    );
  });
});
