// @vitest-environment jsdom
import type { StudentSessionInfo } from '@gradify/shared';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { Lobby } from './Lobby';

const mocks = vi.hoisted(() => ({ createSocket: vi.fn(), resolveSession: vi.fn() }));
vi.mock('@/lib/socket', () => ({ createSocket: mocks.createSocket }));
vi.mock('@/features/exam/useStudentSession', () => ({ resolveSession: mocks.resolveSession }));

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
  const socket = {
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
    count: (waiting: number, sessionId = SESSION_ID) =>
      act(() => {
        for (const handler of handlers.get('lobby:count') ?? []) handler({ sessionId, waiting });
      }),
  };
}

async function renderLobby() {
  const fake = fakeSocket();
  mocks.createSocket.mockReturnValue(fake.app);
  mocks.resolveSession.mockResolvedValue({ info: INFO, token: 'token' });
  const view = render(<Lobby code={CODE} />);
  // resolveSession settles, then the socket is made.
  await act(async () => {});
  return { ...fake, ...view };
}

describe('Lobby', () => {
  beforeEach(() => {
    mocks.createSocket.mockReset();
    mocks.resolveSession.mockReset();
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
});
