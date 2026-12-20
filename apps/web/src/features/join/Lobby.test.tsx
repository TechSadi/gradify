// @vitest-environment jsdom
import type { StudentSessionInfo } from '@gradify/shared';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { errorResponse, jsonResponse } from '@/test/fixtures';
import { stubApi } from '@/test/render';
import { Lobby } from './Lobby';
import { clearStudentTokens } from './studentApi';

const mocks = vi.hoisted(() => ({
  createSocket: vi.fn(),
  resolveSession: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('@/lib/socket', () => ({ createSocket: mocks.createSocket }));
vi.mock('@/features/exam/useStudentSession', () => ({ resolveSession: mocks.resolveSession }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: mocks.replace }),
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

async function renderLobby(attempt: () => Response = notStarted) {
  const api = stubApi({ [GET]: attempt });
  const fake = fakeSocket();
  mocks.createSocket.mockReturnValue(fake.app);
  mocks.resolveSession.mockResolvedValue({ info: INFO, token: 'token' });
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

  it('moves to the exam on session:started, once the attempt loads', async () => {
    let started = false;
    const { api, fire } = await renderLobby(() =>
      started ? jsonResponse(200, ATTEMPT) : notStarted(),
    );
    expect(mocks.replace).not.toHaveBeenCalled();

    started = true;
    await fire('session:started', {
      sessionId: SESSION_ID,
      endsAt: 1_765_000_900_000,
      serverNow: 1_765_000_000_000,
    });
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/exam/${CODE}`));
    expect(mocks.replace).toHaveBeenCalledTimes(1);
    expect(api.sent.at(-1)?.route).toBe(GET);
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
    expect(listeners('connect')).toBe(0);
  });
});
