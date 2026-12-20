// @vitest-environment jsdom
import type { Ack, LiveSession, RosterRow, SessionCounts } from '@gradify/shared';
import { act, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { counts, LIVE_SESSION, rosterRow, SESSION_ID } from './liveFixtures';
import { LiveView } from './LiveView';

const mocks = vi.hoisted(() => ({ createSocket: vi.fn() }));
vi.mock('@/lib/socket', () => ({ createSocket: mocks.createSocket }));

interface Snapshot {
  session: LiveSession;
  counts: SessionCounts;
  roster: RosterRow[];
  serverNow: number;
}
type WatchAck = Ack<Snapshot>;

/** A stand-in for createSocket: the test connects it and sends server events by hand. */
function fakeSocket(answer: () => WatchAck) {
  const handlers = new Map<string, Set<(...args: unknown[]) => void>>();
  const socket = {
    connected: false,
    on(event: string, handler: (...args: unknown[]) => void) {
      handlers.set(event, (handlers.get(event) ?? new Set()).add(handler));
      return socket;
    },
    off(event: string, handler: (...args: unknown[]) => void) {
      handlers.get(event)?.delete(handler);
      return socket;
    },
  };
  const emitWithAck = vi.fn(async (event: string, _payload: unknown) =>
    event === 'live:watch' ? answer() : { ok: true, data: {} },
  );
  const close = vi.fn();
  const fire = async (event: string, ...args: unknown[]) => {
    await act(async () => {
      for (const handler of handlers.get(event) ?? []) handler(...args);
    });
  };
  return {
    app: { socket, emitWithAck, close },
    emitWithAck,
    close,
    listeners: (event: string) => handlers.get(event)?.size ?? 0,
    connect: () => {
      socket.connected = true;
      return fire('connect');
    },
    disconnect: () => {
      socket.connected = false;
      return fire('disconnect', 'transport close');
    },
    send: (event: string, payload: unknown) => fire(event, payload),
  };
}

const snapshot = (
  roster: RosterRow[] = [rosterRow(1, { name: 'Aminata K.' }), rosterRow(2, { name: 'Moussa D.' })],
  session: LiveSession = LIVE_SESSION,
): WatchAck => ({
  ok: true,
  data: {
    session,
    counts: counts({ joined: roster.length, waiting: roster.length }),
    roster,
    serverNow: Date.now(),
  },
});

const names = () =>
  within(screen.getByRole('table'))
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.querySelector('.truncate')?.textContent);

async function renderLive(answer: () => WatchAck = () => snapshot()) {
  const fake = fakeSocket(answer);
  mocks.createSocket.mockReturnValue(fake.app);
  const view = render(<LiveView sessionId={SESSION_ID} />);
  await fake.connect();
  return { ...fake, ...view };
}

describe('LiveView', () => {
  beforeEach(() => mocks.createSocket.mockReset());

  it('opens a teacher socket and watches the session once connected', async () => {
    const { emitWithAck } = await renderLive();
    expect(mocks.createSocket).toHaveBeenCalledWith({ kind: 'teacher' });
    expect(emitWithAck).toHaveBeenCalledWith('live:watch', { sessionId: SESSION_ID });
  });

  it('shows the lobby: title, details, a disabled Start exam, the code and the roster', async () => {
    const { container } = await renderLive();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Data Structures — Quiz 3' }),
    ).toBeTruthy();
    expect(screen.getByText('15 questions · 15 min · Live classroom')).toBeTruthy();
    const start = screen.getByRole('button', { name: 'Start exam' }) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    expect(screen.getByText('482 913')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Joined so far' })).toBeTruthy();
    expect(names()).toEqual(['Aminata K.', 'Moussa D.']);
    await expectAccessible(container);
  });

  it('adds joining students as rows and updates the count', async () => {
    const { send } = await renderLive();
    await send('roster:update', {
      sessionId: SESSION_ID,
      counts: counts({ joined: 3, waiting: 3 }),
      rows: [rosterRow(3, { name: 'Fatou S.' })],
    });
    expect(names()).toEqual(['Aminata K.', 'Moussa D.', 'Fatou S.']);
    expect(screen.getByText('students joined').parentElement?.textContent).toBe(
      '3 students joined',
    );
  });

  it('shows a student whose phone went away as Disconnected', async () => {
    const { send } = await renderLive();
    await send('roster:update', {
      sessionId: SESSION_ID,
      counts: counts({ joined: 2, waiting: 1, disconnected: 1 }),
      rows: [rosterRow(2, { name: 'Moussa D.', status: 'disconnected' })],
    });
    expect(screen.getByText('Disconnected')).toBeTruthy();
    expect(names()).toEqual(['Aminata K.', 'Moussa D.']);
  });

  it('watches again after a reconnect and shows the new snapshot', async () => {
    let roster = [rosterRow(1, { name: 'Aminata K.' }), rosterRow(2, { name: 'Moussa D.' })];
    const { disconnect, connect, emitWithAck } = await renderLive(() => snapshot(roster));
    await disconnect();
    roster = [rosterRow(1, { name: 'Aminata K.' }), rosterRow(4, { name: 'Awa B.' })];
    await connect();
    expect(emitWithAck.mock.calls.filter(([event]) => event === 'live:watch')).toHaveLength(2);
    expect(names()).toEqual(['Aminata K.', 'Awa B.']);
  });

  it('says it is reconnecting after 3 s without a connection', async () => {
    const { disconnect } = await renderLive();
    vi.useFakeTimers();
    try {
      await disconnect();
      expect(screen.queryByText('Connection lost, reconnecting…')).toBeNull();
      act(() => vi.advanceTimersByTime(3_000));
      expect(screen.getByText('Connection lost, reconnecting…')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows not found for another teacher’s session', async () => {
    await renderLive(() => ({
      ok: false,
      error: { code: 'NOT_FOUND', message: 'We couldn’t find that.' },
    }));
    expect(screen.getByRole('heading', { name: 'We couldn’t find that.' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start exam' })).toBeNull();
  });

  it('shows no Start exam for a scheduled session', async () => {
    await renderLive(() => snapshot([], { ...LIVE_SESSION, mode: 'scheduled', state: 'open' }));
    expect(screen.queryByRole('button', { name: 'Start exam' })).toBeNull();
    expect(screen.getByText('No students have joined yet.')).toBeTruthy();
  });

  it('says loading until the snapshot arrives', () => {
    const fake = fakeSocket(() => snapshot());
    mocks.createSocket.mockReturnValue(fake.app);
    render(<LiveView sessionId={SESSION_ID} />);
    expect(
      screen.getByText('Loading the live classroom…').closest('[role="status"]'),
    ).not.toBeNull();
  });

  it('unwatches, stops listening and closes the socket when the page closes', async () => {
    const { unmount, emitWithAck, close, listeners } = await renderLive();
    unmount();
    expect(emitWithAck).toHaveBeenLastCalledWith('live:unwatch', { sessionId: SESSION_ID });
    expect(close).toHaveBeenCalledOnce();
    expect(listeners('roster:update')).toBe(0);
  });
});
