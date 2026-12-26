// @vitest-environment jsdom
import type { StudentSessionInfo } from '@gradify/shared';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { expectAccessible } from '@/test/axe';
import { errorResponse, jsonResponse } from '@/test/fixtures';
import { stubApi } from '@/test/render';
import { Lobby, START_SPREAD_MS } from './Lobby';
import { clearStudentTokens } from './studentApi';

const mocks = vi.hoisted(() => ({
  createSocket: vi.fn(),
  resolveSession: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
}));
vi.mock('@/lib/socket', () => ({ createSocket: mocks.createSocket }));
vi.mock('@/features/exam/useStudentSession', () => ({ resolveSession: mocks.resolveSession }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
}));

const GET = 'GET /api/student/attempt';
const ATTEMPT = {
  attempt: {
    id: '0193b3c4-5d6e-7f80-8a9b-0000000000d1',
    status: 'in_progress',
    startedAt: 1_765_000_000_000,
    deadlineAt: 1_765_000_900_000,
    questionCount: 0,
  },
  questions: [],
  answers: {},
  flags: [],
  serverNow: 1_765_000_000_000,
  monitoring: 'standard',
  instructions: null,
  session: { state: 'running', pausedAt: null },
};

const CODE = '482913';
const SESSION_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000a1';
const INFO: StudentSessionInfo = {
  sessionId: SESSION_ID,
  joinCode: CODE,
  mode: 'live',
  state: 'lobby',
  examTitle: 'Data Structures — Quiz 3',
  teacherName: 'Dr. A. Ndiaye',
  questionCount: 15,
  timeLimitSec: 900,
  opensAt: null,
  closesAt: null,
  instructions: null,
  monitoring: 'standard',
};

function fakeSocket() {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  const fire = (event: string, payload?: unknown) =>
    act(async () => {
      for (const handler of handlers.get(event) ?? []) handler(payload);
    });
  const socket = {
    connected: false,
    on(event: string, handler: (payload: unknown) => void) {
      handlers.set(event, (handlers.get(event) ?? new Set()).add(handler));
      return socket;
    },
    off(event: string, handler: (payload: unknown) => void) {
      handlers.get(event)?.delete(handler);
      return socket;
    },
  };
  const close = vi.fn();
  return {
    app: { socket, close, emitWithAck: vi.fn() },
    close,
    fire,
    listeners: (event: string) => handlers.get(event)?.size ?? 0,
    count: (waiting: number, sessionId = SESSION_ID) =>
      act(() => {
        for (const handler of handlers.get('lobby:count') ?? []) handler({ sessionId, waiting });
      }),
  };
}

/** Before the start: no attempt yet. */
const notStarted = () => errorResponse(404, 'NOT_FOUND');

async function renderLobby(attempt: () => Response = notStarted, info = INFO) {
  const api = stubApi({ [GET]: attempt });
  const fake = fakeSocket();
  mocks.createSocket.mockReturnValue(fake.app);
  mocks.resolveSession.mockResolvedValue({ info, token: 'token' });
  const view = render(<Lobby code={CODE} />);
  // resolveSession settles, then the socket is made.
  await act(async () => {});
  return { ...fake, ...view, api };
}

const gets = (api: ReturnType<typeof stubApi>) =>
  api.sent.filter(({ route }) => route === GET).length;

describe('Lobby', () => {
  beforeEach(() => {
    mocks.createSocket.mockReset();
    mocks.resolveSession.mockReset();
    mocks.replace.mockReset();
    mocks.push.mockReset();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
    clearStudentTokens();
  });

  it('opens the student socket of the session behind the code', async () => {
    await renderLobby();
    expect(mocks.resolveSession).toHaveBeenCalledWith(CODE);
    expect(mocks.createSocket).toHaveBeenCalledWith(
      { kind: 'student', sessionId: SESSION_ID },
      expect.anything(),
    );
  });

  it('keeps the waiting room copy', async () => {
    await renderLobby();
    expect(screen.getByRole('heading', { level: 1, name: 'You’re in' })).toBeTruthy();
    expect(screen.getByText(/Waiting for your teacher to start the exam\./)).toBeTruthy();
  });

  it.each(['standard', 'strict'] as const)(
    'says the exam is monitored (%s)',
    async (monitoring) => {
      const { container } = await renderLobby(notStarted, { ...INFO, monitoring });
      expect(screen.getByText('Monitored exam · tab changes are recorded')).toBeTruthy();
      await expectAccessible(container);
    },
  );

  it('says nothing about monitoring when it is off', async () => {
    await renderLobby(notStarted, { ...INFO, monitoring: 'off' });
    expect(screen.queryByText(/Monitored exam/)).toBeNull();
  });

  it('shows the waiting count once the first one arrives, and updates it', async () => {
    const { count, container } = await renderLobby();
    expect(screen.queryByText(/waiting$/)).toBeNull();

    await count(38);
    const pill = screen.getByText('38 students waiting');
    expect(pill.closest('[aria-live="polite"]')).not.toBeNull();

    await count(39);
    expect(screen.getByText('39 students waiting')).toBeTruthy();
    expect(screen.queryByText('38 students waiting')).toBeNull();
    await expectAccessible(container);
  });

  it('says "student" for one', async () => {
    const { count } = await renderLobby();
    await count(1);
    expect(screen.getByText('1 student waiting')).toBeTruthy();
  });

  it('ignores a count for another session', async () => {
    const { count } = await renderLobby();
    await count(5, '0193b3c4-5d6e-7f80-8a9b-0000000000ff');
    expect(screen.queryByText(/waiting$/)).toBeNull();
  });

  it('closes the socket when the page closes', async () => {
    const { unmount, close } = await renderLobby();
    unmount();
    expect(close).toHaveBeenCalledOnce();
  });

  it('shows no count when the session can’t be found', async () => {
    mocks.resolveSession.mockRejectedValue(new Error('offline'));
    render(<Lobby code={CODE} />);
    await act(async () => {});
    expect(mocks.createSocket).not.toHaveBeenCalled();
    expect(screen.getByText(/Waiting for your teacher/)).toBeTruthy();
  });

  it('stays in the waiting room while there is no attempt', async () => {
    const { api, fire } = await renderLobby();
    await fire('connect');
    expect(gets(api)).toBeGreaterThan(0);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  describe('when the exam starts, ends or the server is busy', () => {
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const started = {
      sessionId: SESSION_ID,
      endsAt: 1_765_000_900_000,
      serverNow: 1_765_000_000_000,
    };
    const ended = (sessionId = SESSION_ID) => ({ sessionId, reason: 'teacher', serverNow: 1 });
    const closedCard = () => screen.queryByRole('heading', { name: 'This exam is closed' });
    const busy = (retryAfterSec?: number) => {
      const response = errorResponse(429, 'RATE_LIMITED');
      if (retryAfterSec) response.headers.set('Retry-After', String(retryAfterSec));
      return response;
    };
    const offline = (): Response => {
      throw new TypeError('Failed to fetch');
    };
    const fatal = (code: string) => {
      const [, options] = mocks.createSocket.mock.calls[0] as [
        unknown,
        { onFatal: (code: string) => void },
      ];
      act(() => options.onFatal(code));
    };

    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('moves to the exam on session:started without asking for the attempt', async () => {
      const { api, fire } = await renderLobby();
      const before = gets(api);
      await fire('session:started', started);
      await fire('session:started', started);
      await wait(START_SPREAD_MS);
      expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(`/exam/${CODE}`);
      await wait(60_000);
      expect(gets(api)).toBe(before);
    });

    it('does not move once the page is left', async () => {
      const { fire, unmount } = await renderLobby();
      await fire('session:started', started);
      unmount();
      await wait(START_SPREAD_MS);
      expect(mocks.replace).not.toHaveBeenCalled();
    });

    it('asks again after a 429, not before Retry-After, then moves', async () => {
      const answers = [() => busy(20), () => jsonResponse(200, ATTEMPT)];
      const { api, fire } = await renderLobby(() => answers.shift()!());
      expect(gets(api)).toBe(1);
      // A reconnect must not jump the wait, nor start a second chain.
      await fire('connect');
      await wait(19_900);
      expect(gets(api)).toBe(1);
      expect(mocks.replace).not.toHaveBeenCalled();
      await wait(2_000);
      expect(gets(api)).toBe(2);
      expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(`/exam/${CODE}`);
    });

    it.each([
      ['a 5xx', () => errorResponse(503, 'INTERNAL_ERROR')],
      ['a lost connection', offline],
    ])('keeps asking after %s, more and more slowly, until there is an answer', async (_, fail) => {
      let answer: () => Response = fail;
      const { api } = await renderLobby(() => answer());
      await wait(15_000);
      const early = gets(api);
      expect(early).toBeGreaterThanOrEqual(4);
      await wait(60_000);
      expect(gets(api) - early).toBeLessThanOrEqual(5);
      answer = () => jsonResponse(200, ATTEMPT);
      await wait(30_000);
      expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(`/exam/${CODE}`);
    });

    it('asks at once when the connection is back after a lost one', async () => {
      const answers = [offline, () => jsonResponse(200, ATTEMPT)];
      const { fire } = await renderLobby(() => answers.shift()!());
      await fire('connect');
      await wait(0);
      expect(mocks.replace).toHaveBeenCalledTimes(1);
    });

    it('does not ask again after NOT_FOUND by itself', async () => {
      const { api } = await renderLobby();
      await wait(120_000);
      expect(gets(api)).toBe(1);
    });

    it('stops asking when the page is left', async () => {
      const { api, unmount } = await renderLobby(() => busy());
      unmount();
      await wait(120_000);
      expect(gets(api)).toBe(1);
    });

    it('stops asking when the student continues on another device', async () => {
      const { api } = await renderLobby(() => busy());
      fatal('PARTICIPANT_REPLACED');
      await wait(120_000);
      expect(gets(api)).toBe(1);
    });

    it('does not move when the student continues on another device just after the start', async () => {
      const { fire } = await renderLobby();
      await fire('session:started', started);
      fatal('PARTICIPANT_REPLACED');
      await wait(START_SPREAD_MS);
      expect(mocks.replace).not.toHaveBeenCalled();
      expect(screen.getByRole('heading', { name: 'This tab is closed' })).toBeTruthy();
    });

    it('opens the room once a busy server lets it find the session', async () => {
      stubApi({ [GET]: notStarted });
      const fake = fakeSocket();
      mocks.createSocket.mockReturnValue(fake.app);
      mocks.resolveSession
        .mockRejectedValueOnce(new ApiError('RATE_LIMITED', 'msg', 429))
        .mockResolvedValue({ info: INFO, token: 'token' });
      render(<Lobby code={CODE} />);
      await wait(0);
      expect(mocks.createSocket).not.toHaveBeenCalled();
      await wait(1_000);
      expect(mocks.createSocket).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['EXAM_CLOSED', () => errorResponse(409, 'EXAM_CLOSED')],
      ['NOT_FOUND', notStarted],
    ])('shows the closed card on session:ended (the attempt: %s)', async (_, answer) => {
      let current = notStarted;
      const { fire, close, container } = await renderLobby(() => current());
      await fire('session:ended', ended('0193b3c4-5d6e-7f80-8a9b-0000000000ff'));
      await wait(0);
      expect(closedCard()).toBeNull();
      current = answer;
      await fire('session:ended', ended());
      await wait(0);
      expect(closedCard()).not.toBeNull();
      expect(screen.queryByText(/Waiting for your teacher/)).toBeNull();
      expect(close).toHaveBeenCalled();
      expect(mocks.replace).not.toHaveBeenCalled();
      vi.useRealTimers();
      await expectAccessible(container);
    });

    it('sends a student who has an attempt to it when the session ends', async () => {
      let answer = notStarted;
      const { fire } = await renderLobby(() => answer());
      answer = () => jsonResponse(200, ATTEMPT);
      await fire('session:ended', ended());
      await wait(0);
      expect(closedCard()).toBeNull();
      expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(`/exam/${CODE}`);
    });

    it('shows the closed card when the exam had ended before the page opened', async () => {
      const { api } = await renderLobby(() => errorResponse(409, 'EXAM_CLOSED'));
      await wait(0);
      expect(closedCard()).not.toBeNull();
      act(() => screen.getByRole('button', { name: 'Join a different exam' }).click());
      expect(mocks.push).toHaveBeenCalledWith('/join');
      await wait(120_000);
      expect(gets(api)).toBe(1);
    });
  });

  it('ignores session:started for another session', async () => {
    const { api, fire } = await renderLobby();
    const before = gets(api);
    await fire('session:started', {
      sessionId: '0193b3c4-5d6e-7f80-8a9b-0000000000ff',
      endsAt: 1,
      serverNow: 1,
    });
    expect(gets(api)).toBe(before);
  });

  it('moves straight to the exam when it already started (resync on open)', async () => {
    await renderLobby(() => jsonResponse(200, ATTEMPT));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/exam/${CODE}`));
  });

  it('checks again on every reconnect, in case the start was missed while offline', async () => {
    let started = false;
    const { api, fire } = await renderLobby(() =>
      started ? jsonResponse(200, ATTEMPT) : notStarted(),
    );
    await fire('connect');
    await fire('disconnect');
    expect(mocks.replace).not.toHaveBeenCalled();
    const before = gets(api);

    started = true;
    await fire('connect');
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/exam/${CODE}`));
    expect(gets(api)).toBe(before + 1);
  });

  it('says the tab is closed when the student continues on another device', async () => {
    const { container } = await renderLobby();
    const [, options] = mocks.createSocket.mock.calls[0] as [
      unknown,
      { onFatal?: (code: string) => void },
    ];
    act(() => options.onFatal?.('PARTICIPANT_REPLACED'));
    expect(screen.getByRole('heading', { level: 1, name: 'This tab is closed' })).toBeTruthy();
    expect(screen.getByText('You continued on another device. This tab is closed.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to homepage' })).toBeTruthy();
    expect(screen.queryByText(/Waiting for your teacher/)).toBeNull();
    await expectAccessible(container);
  });

  it('stops listening when the page closes', async () => {
    const { unmount, listeners } = await renderLobby();
    unmount();
    expect(listeners('session:started')).toBe(0);
    expect(listeners('session:ended')).toBe(0);
    expect(listeners('connect')).toBe(0);
  });
});
