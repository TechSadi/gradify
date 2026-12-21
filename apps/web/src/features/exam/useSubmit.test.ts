// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStudentTokens } from '@/features/join/studentApi';
import type { AppSocket } from '@/lib/socket';
import { errorResponse, jsonResponse } from '@/test/fixtures';
import { readResult } from './storage';
import { SUBMIT_FALLBACK_MS, useSubmit } from './useSubmit';

const replace = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, push: vi.fn() }) }));

const CODE = '482913';
const SESSION_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000a1';
const ATTEMPT_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000d1';
const SUBMIT = 'POST /api/student/attempt/submit';
const RESULT = {
  attemptId: ATTEMPT_ID,
  reason: 'student',
  score: 12,
  maxScore: 15,
  percent: 80,
} as const;

/** fetch that answers in turn; a thrown answer is a request that never reached the server. */
function stubFetch(answers: (() => Response)[], log: string[]) {
  const sent: { route: string; body: unknown; auth: string | null }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const route = `${init?.method ?? 'GET'} ${url}`;
      log.push(route);
      sent.push({
        route,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        auth: new Headers(init?.headers).get('Authorization'),
      });
      const answer = answers.shift();
      if (!answer) throw new Error(`Unexpected request: ${route}`);
      return answer();
    }),
  );
  return sent;
}

const offline = () => {
  throw new TypeError('Failed to fetch');
};

/** Only what useSubmit uses: 'connect' listeners. */
function fakeSocket() {
  const listeners = new Set<() => void>();
  const socket = {
    on: (_event: string, fn: () => void) => listeners.add(fn),
    off: (_event: string, fn: () => void) => listeners.delete(fn),
  };
  return {
    app: { socket } as unknown as AppSocket,
    listeners,
    connect: () => listeners.forEach((fn) => fn()),
  };
}

function mount(log: string[]) {
  const leave = vi.fn();
  const socket = fakeSocket();
  const flush = vi.fn(async () => {
    log.push('flush');
  });
  const hook = renderHook(() =>
    useSubmit({
      code: CODE,
      sessionId: SESSION_ID,
      token: 'student-jwt',
      attemptId: ATTEMPT_ID,
      flush,
      freeze: vi.fn(),
      sync: { isInSync: () => true, whenInSync: async () => {}, recheck: vi.fn() },
      onClock: vi.fn(),
      onPaused: vi.fn(),
      leave,
      socket: socket.app,
      retryDelaysMs: [0, 0, 0],
    }),
  );
  return { ...hook, flush, leave, socket };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  sessionStorage.clear();
  clearStudentTokens();
});

describe('useSubmit', () => {
  it('flushes the waiting answers before it posts, then caches the result and goes to /done', async () => {
    const log: string[] = [];
    const sent = stubFetch([() => jsonResponse(200, RESULT)], log);
    const { result } = mount(log);

    await act(() => result.current.submit());

    expect(log).toEqual(['flush', SUBMIT]);
    expect(sent[0]?.auth).toBe('Bearer student-jwt');
    expect(Object.keys(sent[0]?.body as object)).toEqual(['submitKey']);
    expect(readResult(SESSION_ID)).toEqual(RESULT);
    expect(replace).toHaveBeenCalledWith(`/exam/${CODE}/done`);
    expect(result.current.error).toBeNull();
  });

  it('retries a request that did not reach the server with the same submit key', async () => {
    const log: string[] = [];
    const sent = stubFetch([offline, offline, () => jsonResponse(200, RESULT)], log);
    const { result } = mount(log);

    await act(() => result.current.submit());

    expect(sent).toHaveLength(3);
    const keys = sent.map(({ body }) => (body as { submitKey: string }).submitKey);
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it('keeps the key for a submit that is tried again later', async () => {
    const log: string[] = [];
    const sent = stubFetch([() => errorResponse(500, 'INTERNAL_ERROR')], log);
    const { result } = mount(log);

    await act(() => result.current.submit());
    expect(sent).toHaveLength(1);
    expect(result.current.error).not.toBeNull();
    expect(replace).not.toHaveBeenCalled();

    const again = stubFetch([() => jsonResponse(200, RESULT)], log);
    await act(() => result.current.submit());
    expect((again[0]?.body as { submitKey: string }).submitKey).toBe(
      (sent[0]?.body as { submitKey: string }).submitKey,
    );
    expect(replace).toHaveBeenCalledWith(`/exam/${CODE}/done`);
  });

  describe('with no connection', () => {
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

    /** Submits and uses up the retries. */
    async function submitOffline() {
      const log: string[] = [];
      const answers: (() => Response)[] = [offline, offline, offline, offline];
      const sent = stubFetch(answers, log);
      const hook = mount(log);
      const done = vi.fn();
      act(() => void hook.result.current.submit().then(done));
      await wait(10);
      expect(sent).toHaveLength(4);
      // Still submitting: no error.
      expect(hook.result.current.error).toBeNull();
      expect(done).not.toHaveBeenCalled();
      return { ...hook, sent, answers, done };
    }

    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it.each(['the socket reconnects', 'the browser is online'])(
      'sends again with the same key when %s',
      async (how) => {
        const { sent, answers, socket, done } = await submitOffline();
        answers.push(() => jsonResponse(200, RESULT));
        if (how === 'the socket reconnects') socket.connect();
        else window.dispatchEvent(new Event('online'));
        await wait(0);
        expect(sent).toHaveLength(5);
        const keys = sent.map(({ body }) => (body as { submitKey: string }).submitKey);
        expect(new Set(keys).size).toBe(1);
        expect(done).toHaveBeenCalled();
        expect(replace).toHaveBeenCalledTimes(1);
      },
    );

    it('tries again slowly when no reconnect is noticed', async () => {
      const { sent, answers } = await submitOffline();
      answers.push(offline, () => jsonResponse(200, RESULT));
      await wait(SUBMIT_FALLBACK_MS - 100);
      expect(sent).toHaveLength(4);
      await wait(100);
      expect(sent).toHaveLength(5);
      await wait(SUBMIT_FALLBACK_MS);
      expect(sent).toHaveLength(6);
      expect(replace).toHaveBeenCalledTimes(1);
      await wait(SUBMIT_FALLBACK_MS * 2);
      expect(sent).toHaveLength(6);
    });

    it('stops once the result came another way', async () => {
      const { sent, result, socket, done } = await submitOffline();
      act(() => result.current.showResult());
      socket.connect();
      await wait(SUBMIT_FALLBACK_MS * 2);
      expect(sent).toHaveLength(4);
      expect(done).toHaveBeenCalled();
    });

    it('stops when the page is left', async () => {
      const { sent, unmount, socket } = await submitOffline();
      unmount();
      expect(socket.listeners.size).toBe(0);
      window.dispatchEvent(new Event('online'));
      await wait(SUBMIT_FALLBACK_MS * 2);
      expect(sent).toHaveLength(4);
    });

    it('shows a refusal that comes after the reconnect', async () => {
      const { answers, result, socket } = await submitOffline();
      answers.push(() => errorResponse(429, 'RATE_LIMITED'));
      socket.connect();
      await wait(0);
      expect(result.current.error).not.toBeNull();
    });
  });

  it('forgets the waiting answers on every way to the result page', async () => {
    const log: string[] = [];
    stubFetch([() => jsonResponse(200, RESULT)], log);
    const { result, leave } = mount(log);
    act(() => result.current.showResult());
    expect(leave).toHaveBeenCalledTimes(1);

    const second = mount(log);
    await act(() => second.result.current.submit());
    expect(second.leave).toHaveBeenCalledTimes(1);
  });

  it('does not post when the result came while the answers were being sent', async () => {
    const log: string[] = [];
    const sent = stubFetch([], log);
    const { result, flush } = mount(log);
    flush.mockImplementation(async () => result.current.showResult());
    await act(() => result.current.submit());
    expect(sent).toHaveLength(0);
    expect(result.current.error).toBeNull();
  });

  it('does not retry a refusal, and renews an expired token once', async () => {
    const log: string[] = [];
    stubFetch(
      [
        () => errorResponse(401, 'TOKEN_EXPIRED'),
        () => jsonResponse(200, { accessToken: 'fresh-jwt' }),
        () => errorResponse(429, 'RATE_LIMITED'),
      ],
      log,
    );
    const { result } = mount(log);
    await act(() => result.current.submit());
    expect(log).toEqual([
      'flush',
      SUBMIT,
      `POST /api/student/sessions/${SESSION_ID}/token`,
      SUBMIT,
    ]);
    expect(result.current.error).not.toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it('sends one submit when asked twice at once', async () => {
    const log: string[] = [];
    const sent = stubFetch([() => jsonResponse(200, RESULT)], log);
    const { result, flush } = mount(log);
    await act(() => Promise.all([result.current.submit(), result.current.submit()]));
    expect(flush).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
  });
});
