// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearStudentTokens } from '@/features/join/studentApi';
import { errorResponse, jsonResponse } from '@/test/fixtures';
import { readResult } from './storage';
import { useSubmit } from './useSubmit';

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

function mount(log: string[]) {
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
      retryDelaysMs: [0, 0, 0],
    }),
  );
  return { ...hook, flush };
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
    const sent = stubFetch([offline, offline, offline, offline], log);
    const { result } = mount(log);

    await act(() => result.current.submit());
    // Gave up after 3 retries, and says why.
    expect(sent).toHaveLength(4);
    expect(result.current.error).toBe(
      'We can’t reach the server. Check your connection and try again.',
    );
    expect(replace).not.toHaveBeenCalled();

    const again = stubFetch([() => jsonResponse(200, RESULT)], log);
    await act(() => result.current.submit());
    expect((again[0]?.body as { submitKey: string }).submitKey).toBe(
      (sent[0]?.body as { submitKey: string }).submitKey,
    );
    expect(replace).toHaveBeenCalledWith(`/exam/${CODE}/done`);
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
