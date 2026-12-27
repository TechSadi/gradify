// @vitest-environment jsdom
import {
  type Ack,
  ERROR_MESSAGES,
  type LiveSession,
  type RosterRow,
  SESSION_END_ACK_TIMEOUT_MS,
  type SessionCounts,
} from '@gradify/shared';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AckTimeoutError } from '@/lib/socket';
import { expectAccessible } from '@/test/axe';
import { counts, LIVE_SESSION, rosterRow, SESSION_ID } from './liveFixtures';
import { LiveView } from './LiveView';

const mocks = vi.hoisted(() => ({
  createSocket: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/lib/socket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/socket')>()),
  createSocket: mocks.createSocket,
}));

interface Snapshot {
  session: LiveSession;
  counts: SessionCounts;
  roster: RosterRow[];
  serverNow: number;
}
type WatchAck = Ack<Snapshot>;

/** A command's answer: an ack, or a rejection such as AckTimeoutError. */
type Reply = (event: string, payload: unknown) => unknown;

/** A stand-in for createSocket: the test connects it and sends server events by hand. */
function fakeSocket(answer: () => WatchAck | Promise<WatchAck>, reply?: Reply) {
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
  const emitWithAck = vi.fn(async (event: string, payload: unknown, _timeoutMs?: number) => {
    if (event === 'live:watch') return answer();
    if (event === 'clock:ping') return { ok: true, data: { serverNow: Date.now() } };
    return reply ? reply(event, payload) : { ok: true, data: {} };
  });
  const close = vi.fn();
  const reconnectNow = vi.fn();
  const fire = async (event: string, ...args: unknown[]) => {
    await act(async () => {
      for (const handler of handlers.get(event) ?? []) handler(...args);
    });
  };
  return {
    app: { socket, emitWithAck, close, reconnectNow },
    reconnectNow,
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

async function renderLive(
  answer: () => WatchAck | Promise<WatchAck> = () => snapshot(),
  reply?: Reply,
) {
  const fake = fakeSocket(answer, reply);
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

  it('shows the lobby: title, details, Start exam, the code and the roster', async () => {
    const { container } = await renderLive();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Data Structures — Quiz 3' }),
    ).toBeTruthy();
    expect(screen.getByText('15 questions · 15 min · Live classroom')).toBeTruthy();
    const start = screen.getByRole('button', { name: 'Start exam' }) as HTMLButtonElement;
    expect(start.disabled).toBe(false);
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
      // What was there stays on screen.
      expect(names()).toEqual(['Aminata K.', 'Moussa D.']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers Retry now, without the students’ message', async () => {
    const { disconnect, reconnectNow } = await renderLive();
    vi.useFakeTimers();
    try {
      await disconnect();
      act(() => vi.advanceTimersByTime(3_000));
      act(() => screen.getByRole('button', { name: 'Retry now' }).click());
      expect(reconnectNow).toHaveBeenCalledOnce();
      expect(screen.queryByText(/your answers are saved/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('says a quiet "Reconnecting…" while the server restarts', async () => {
    const { disconnect, connect, send } = await renderLive();
    await send('server:restarting', {});
    await disconnect();
    expect(screen.getByText('Reconnecting…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry now' })).toBeNull();
    await connect();
    expect(screen.queryByText('Reconnecting…')).toBeNull();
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

  it.each(['live', 'scheduled'] as const)('says nobody joined an ended %s one', async (mode) => {
    await renderLive(() => snapshot([], { ...LIVE_SESSION, mode, state: 'ended' }));
    expect(screen.getByText('No students joined this session.')).toBeTruthy();
    expect(screen.queryByText('No students have joined yet.')).toBeNull();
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

// ---------------------------------------------------------------------------
// Step 3.2: Start, Pause, Resume, End exam now
// ---------------------------------------------------------------------------

const FIFTEEN_MIN = 900_000;

function runningSession(changes: Partial<LiveSession> = {}): LiveSession {
  const now = Date.now();
  return {
    ...LIVE_SESSION,
    state: 'running',
    startedAt: now,
    endsAt: now + FIFTEEN_MIN,
    ...changes,
  };
}

/** A running class: 1 submitted, 2 answering (one flagged), 1 disconnected. */
const runningSnapshot = (session: LiveSession = runningSession()): WatchAck => ({
  ok: true,
  data: {
    session,
    counts: counts({ joined: 4, submitted: 1, answering: 2, disconnected: 1, flagged: 1 }),
    roster: [
      rosterRow(1, { name: 'Aminata K.', status: 'submitted', answered: 15 }),
      rosterRow(2, { name: 'Moussa D.', status: 'answering', answered: 6 }),
      rosterRow(3, {
        name: 'Fatou S.',
        status: 'answering',
        answered: 4,
        flagCount: 1,
        lastFlag: { type: 'tab_hidden', at: Date.now() },
      }),
      rosterRow(4, { name: 'Ibrahima N.', status: 'disconnected', answered: 2 }),
    ],
    serverNow: Date.now(),
  },
});

const commandsSent = (emit: ReturnType<typeof vi.fn>) =>
  emit.mock.calls.map(([event]) => event as string).filter((event) => event.startsWith('session:'));

describe('LiveView: running the exam', () => {
  beforeEach(() => mocks.createSocket.mockReset());

  it('starts the exam with session:start, then shows the running view on session:started', async () => {
    const endsAt = Date.now() + FIFTEEN_MIN;
    const { emitWithAck, send } = await renderLive(undefined, (event) =>
      event === 'session:start'
        ? { ok: true, data: { endsAt, serverNow: Date.now() } }
        : { ok: true, data: {} },
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Start exam' }));
    expect(emitWithAck).toHaveBeenCalledWith('session:start', { sessionId: SESSION_ID });
    await send('session:started', { sessionId: SESSION_ID, endsAt, serverNow: Date.now() });

    expect(screen.queryByRole('button', { name: 'Start exam' })).toBeNull();
    expect(screen.queryByText('482 913')).toBeNull();
    expect(screen.getByText('Time left')).toBeTruthy();
    expect(screen.getByTestId('live-time-left').textContent).toBe('15:00');
    expect(screen.getByRole('heading', { level: 2, name: 'Students' })).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Students' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'End exam now' })).toBeTruthy();
  });

  it('shows the running stats like the mockup, and is accessible', async () => {
    const { container } = await renderLive(() => runningSnapshot());
    expect(screen.getByTestId('live-time-left').textContent).toBe('15:00');
    expect(screen.getByTestId('live-submitted').textContent).toBe('1 of 4 submitted');
    expect(screen.getByText('3 still working · 1 flagged')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Students' })).toBeTruthy();
    await expectAccessible(container);
  });

  it.each(['running', 'paused', 'ended'] as const)(
    'says flags are signals under the roster of a %s exam',
    async (state) => {
      const pausedAt = state === 'paused' ? Date.now() : null;
      await renderLive(() => runningSnapshot(runningSession({ state, pausedAt })));
      expect(screen.getByText('Flags are signals, not proof.')).toBeTruthy();
    },
  );

  it.each([
    ['open', true],
    ['scheduled', false],
  ] as const)('a scheduled exam that is %s shows that note: %s', async (state, isShown) => {
    await renderLive(() => runningSnapshot(runningSession({ mode: 'scheduled', state })));
    expect(screen.queryByText('Flags are signals, not proof.') !== null).toBe(isShown);
  });

  it('leaves that note out of the lobby', async () => {
    await renderLive(() => snapshot([rosterRow(1)]));
    expect(screen.queryByText('Flags are signals, not proof.')).toBeNull();
  });

  it('counts the time down', async () => {
    await renderLive(() => runningSnapshot(runningSession({ endsAt: Date.now() + 62_000 })));
    const time = screen.getByTestId('live-time-left');
    expect(time.textContent).toBe('1:02');
    await waitFor(() => expect(time.textContent).toBe('1:01'), { timeout: 2_500 });
  });

  it('shows the server’s refusal when Start is refused', async () => {
    await renderLive(undefined, () => ({
      ok: false,
      error: { code: 'NO_STUDENTS', message: 'No students have joined yet.' },
    }));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Start exam' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'No students have joined yet.',
    );
    expect(screen.getByRole('button', { name: 'Start exam' })).toBeTruthy();
  });

  it('says to bring the students back when Start finds none of them connected', async () => {
    const message = ERROR_MESSAGES.NO_STUDENTS_CONNECTED;
    await renderLive(undefined, () => ({
      ok: false,
      error: { code: 'NO_STUDENTS_CONNECTED', message },
    }));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Start exam' }));
    expect((await screen.findByRole('alert')).textContent).toBe(message);
    expect(screen.getByRole('button', { name: 'Start exam' })).toHaveProperty('disabled', false);
  });

  it('says the command didn’t go through when no ack comes in 8 s', async () => {
    await renderLive(undefined, async () => {
      throw new AckTimeoutError('session:start');
    });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Start exam' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'That didn’t go through. Try again.',
    );
  });

  it('watches again after INVALID_TRANSITION, to show the current state', async () => {
    let session = LIVE_SESSION;
    const { emitWithAck } = await renderLive(
      () => snapshot(undefined, session),
      () => {
        session = runningSession();
        return {
          ok: false,
          error: {
            code: 'INVALID_TRANSITION',
            message: 'The session has already changed. Refresh to see its current state.',
          },
        };
      },
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Start exam' }));
    await waitFor(() =>
      expect(emitWithAck.mock.calls.filter(([event]) => event === 'live:watch')).toHaveLength(2),
    );
    expect(await screen.findByRole('button', { name: 'End exam now' })).toBeTruthy();
  });

  it('pauses and resumes: the button toggles, a Paused chip shows and the time stops', async () => {
    const session = runningSession();
    const { emitWithAck, send } = await renderLive(
      () => runningSnapshot(session),
      (event) =>
        event === 'session:resume'
          ? { ok: true, data: { endsAt: session.endsAt! + 30_000, serverNow: Date.now() } }
          : { ok: true, data: {} },
    );
    const ue = userEvent.setup();

    await ue.click(screen.getByRole('button', { name: 'Pause' }));
    expect(emitWithAck).toHaveBeenCalledWith('session:pause', { sessionId: SESSION_ID });
    const pausedAt = session.endsAt! - 600_000;
    await send('session:paused', { sessionId: SESSION_ID, pausedAt, serverNow: Date.now() });
    expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    expect(screen.getByText('Paused')).toBeTruthy();
    // Frozen at what was left when the teacher paused: 10 minutes.
    expect(screen.getByTestId('live-time-left').textContent).toBe('10:00');

    await ue.click(screen.getByRole('button', { name: 'Resume' }));
    expect(emitWithAck).toHaveBeenCalledWith('session:resume', { sessionId: SESSION_ID });
    await send('session:resumed', {
      sessionId: SESSION_ID,
      endsAt: Date.now() + 600_000,
      serverNow: Date.now(),
    });
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
    expect(screen.queryByText('Paused')).toBeNull();
    expect(screen.getByTestId('live-time-left').textContent).toBe('10:00');
  });

  it('shows a paused session as paused after a reload', async () => {
    const session = runningSession({ state: 'paused' });
    await renderLive(() => runningSnapshot({ ...session, pausedAt: session.endsAt! - 120_000 }));
    expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy();
    expect(screen.getByTestId('live-time-left').textContent).toBe('2:00');
  });

  it('asks before ending, and Cancel ends nothing', async () => {
    const { emitWithAck } = await renderLive(() => runningSnapshot());
    const ue = userEvent.setup();
    await ue.click(screen.getByRole('button', { name: 'End exam now' }));

    const dialog = await screen.findByRole('dialog', { name: 'End the exam now?' });
    expect(
      within(dialog).getByText(
        'Everyone still working is submitted with the answers they’ve saved. This can’t be undone.',
      ),
    ).toBeTruthy();
    await expectAccessible(dialog);
    await ue.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(commandsSent(emitWithAck)).toEqual([]);
  });

  it('ends with session:end on confirm, then shows Exam ended with a link to the results', async () => {
    const { emitWithAck, send, container } = await renderLive(
      () => runningSnapshot(),
      (event) =>
        event === 'session:end' ? { ok: true, data: { submitted: 3 } } : { ok: true, data: {} },
    );
    const ue = userEvent.setup();
    await ue.click(screen.getByRole('button', { name: 'End exam now' }));
    const dialog = await screen.findByRole('dialog', { name: 'End the exam now?' });
    await ue.click(within(dialog).getByRole('button', { name: 'End exam now' }));

    expect(emitWithAck).toHaveBeenCalledWith(
      'session:end',
      { sessionId: SESSION_ID },
      SESSION_END_ACK_TIMEOUT_MS,
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await send('session:ended', {
      sessionId: SESSION_ID,
      reason: 'teacher',
      serverNow: Date.now(),
    });

    expect(screen.getByRole('heading', { name: 'Exam ended' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See results' }).getAttribute('href')).toBe(
      `/sessions/${SESSION_ID}/results`,
    );
    expect(screen.queryByRole('button', { name: 'End exam now' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    expect(screen.queryByTestId('live-time-left')).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: 'Students' })).toBeTruthy();
    await expectAccessible(container);
  });

  it('keeps the dialog open with the error when the end is refused', async () => {
    await renderLive(
      () => runningSnapshot(),
      async () => {
        throw new AckTimeoutError('session:end');
      },
    );
    const ue = userEvent.setup();
    await ue.click(screen.getByRole('button', { name: 'End exam now' }));
    const dialog = await screen.findByRole('dialog', { name: 'End the exam now?' });
    await ue.click(within(dialog).getByRole('button', { name: 'End exam now' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain(
      'That didn’t go through. Try again.',
    );
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('shows Exam ended when time runs out on the server', async () => {
    const { send } = await renderLive(() => runningSnapshot());
    await send('session:ended', { sessionId: SESSION_ID, reason: 'time', serverNow: Date.now() });
    expect(screen.getByRole('heading', { name: 'Exam ended' })).toBeTruthy();
  });

  it('stops listening to session events when the page closes', async () => {
    const { unmount, listeners } = await renderLive(() => runningSnapshot());
    unmount();
    for (const event of ['session:started', 'session:paused', 'session:resumed', 'session:ended']) {
      expect(listeners(event)).toBe(0);
    }
  });
});

// ---------------------------------------------------------------------------
// Step 3.5: a scheduled exam
// ---------------------------------------------------------------------------

describe('LiveView: a scheduled exam', () => {
  beforeEach(() => mocks.createSocket.mockReset());
  afterEach(() => vi.useRealTimers());

  const MINUTE = 60_000;
  /** Noon on 12 December, in the teacher's own time zone. */
  const NOW = new Date(2026, 11, 12, 12, 0).getTime();
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).getTime();
  const scheduled = (changes: Partial<LiveSession> = {}): LiveSession => ({
    ...LIVE_SESSION,
    mode: 'scheduled',
    state: 'open',
    opensAt: at(12, 9),
    closesAt: at(12, 18),
    ...changes,
  });
  const setNow = () => vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  const watches = (emit: ReturnType<typeof vi.fn>) =>
    emit.mock.calls.filter(([event]) => event === 'live:watch').length;

  it('shows until when it is open, with End exam now and no Pause or Start', async () => {
    setNow();
    const { container } = await renderLive(() => snapshot(undefined, scheduled()));
    expect(screen.getByText('15 questions · 15 min · Open until 18:00')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'End exam now' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start exam' })).toBeNull();
    // Students can still join, and there is no shared time left.
    expect(screen.getByText('482 913')).toBeTruthy();
    expect(screen.queryByTestId('live-time-left')).toBeNull();
    vi.useRealTimers();
    await expectAccessible(container);
  });

  it('names the day when it closes on another one', async () => {
    setNow();
    await renderLive(() => snapshot([], scheduled({ closesAt: at(14, 18) })));
    expect(screen.getByText('15 questions · 15 min · Open until Mon 14 Dec, 18:00')).toBeTruthy();
  });

  it('says when an upcoming one opens, with nothing to end yet', async () => {
    setNow();
    await renderLive(() =>
      snapshot([], scheduled({ state: 'scheduled', opensAt: at(13, 9), closesAt: at(13, 11) })),
    );
    expect(screen.getByText('15 questions · 15 min · Opens Sun 13 Dec, 09:00')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'End exam now' })).toBeNull();
  });

  it('ends early on confirm', async () => {
    setNow();
    const { emitWithAck } = await renderLive(
      () => snapshot(undefined, scheduled()),
      () => ({ ok: true, data: { submitted: 2 } }),
    );
    vi.useRealTimers();
    const ue = userEvent.setup();
    await ue.click(screen.getByRole('button', { name: 'End exam now' }));
    const dialog = await screen.findByRole('dialog', { name: 'End the exam now?' });
    expect(commandsSent(emitWithAck)).toEqual([]);
    await ue.click(within(dialog).getByRole('button', { name: 'End exam now' }));

    expect(commandsSent(emitWithAck)).toEqual(['session:end']);
    expect(await screen.findByRole('heading', { name: 'Exam ended' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'End exam now' })).toBeNull();
  });

  it('shows Exam ended when the window closes, and still takes the last submits', async () => {
    const { send, container } = await renderLive(() =>
      snapshot([rosterRow(1, { status: 'answering' })], scheduled()),
    );
    await send('session:ended', {
      sessionId: SESSION_ID,
      reason: 'window_closed',
      serverNow: Date.now(),
    });
    expect(screen.getByRole('heading', { name: 'Exam ended' })).toBeTruthy();
    expect(screen.getByText('15 questions · 15 min · Scheduled exam')).toBeTruthy();
    expect(screen.queryByText('482 913')).toBeNull();

    await send('roster:update', {
      sessionId: SESSION_ID,
      counts: counts({ joined: 1, submitted: 1 }),
      rows: [rosterRow(1, { status: 'submitted', submittedAt: Date.now() })],
    });
    expect(within(screen.getByRole('table')).getByText('Submitted')).toBeTruthy();
    await expectAccessible(container);
  });

  it('opens by itself at the opening time, watching again once', async () => {
    vi.useFakeTimers({ now: NOW });
    let session = scheduled({ state: 'scheduled', opensAt: NOW + MINUTE });
    const { emitWithAck } = await renderLive(() => snapshot([], session));
    expect(screen.queryByRole('button', { name: 'End exam now' })).toBeNull();
    session = { ...session, state: 'open' };

    await act(() => vi.advanceTimersByTimeAsync(MINUTE - 1));
    expect(watches(emitWithAck)).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(watches(emitWithAck)).toBe(2);
    expect(screen.getByRole('button', { name: 'End exam now' })).toBeTruthy();
    expect(screen.getByText('15 questions · 15 min · Open until 18:00')).toBeTruthy();
  });

  it('does not keep asking when the server still says it has not opened', async () => {
    vi.useFakeTimers({ now: NOW });
    const session = scheduled({ state: 'scheduled', opensAt: NOW + MINUTE });
    const { emitWithAck } = await renderLive(() => snapshot([], session));
    await act(() => vi.advanceTimersByTimeAsync(10 * MINUTE));
    expect(watches(emitWithAck)).toBe(2);
  });

  it('waits for an opening further away than one timeout can', async () => {
    vi.useFakeTimers({ now: NOW });
    const day = 24 * 60 * MINUTE;
    const session = scheduled({
      state: 'scheduled',
      opensAt: NOW + 30 * day,
      closesAt: NOW + 31 * day,
    });
    const { emitWithAck } = await renderLive(() => snapshot([], session));
    await act(() => vi.advanceTimersByTimeAsync(MINUTE));
    expect(watches(emitWithAck)).toBe(1);
  });

  it('stops the timer when the page closes', async () => {
    vi.useFakeTimers({ now: NOW });
    const session = scheduled({ state: 'scheduled', opensAt: NOW + MINUTE });
    const { emitWithAck, unmount } = await renderLive(() => snapshot([], session));
    unmount();
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(watches(emitWithAck)).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Step 3.3: Let them continue on another device
// ---------------------------------------------------------------------------

describe('LiveView: continuing on another device', () => {
  beforeEach(() => {
    mocks.createSocket.mockReset();
    mocks.toast.success.mockReset();
    mocks.toast.error.mockReset();
  });

  const MOUSSA = rosterRow(2).participantId;
  const ITEM = 'Let them continue on another device';

  async function allowRejoin(name: string) {
    const ue = userEvent.setup();
    await ue.click(screen.getByRole('button', { name: `Actions for ${name}` }));
    await ue.click(await screen.findByRole('menuitem', { name: ITEM }));
  }

  it('sends participant:allow-rejoin and says until when', async () => {
    const until = new Date(2026, 11, 12, 14, 17).getTime();
    const { emitWithAck } = await renderLive(
      () => runningSnapshot(),
      (event) =>
        event === 'participant:allow-rejoin'
          ? { ok: true, data: { until } }
          : { ok: true, data: {} },
    );
    await allowRejoin('Moussa D.');
    expect(emitWithAck).toHaveBeenCalledWith('participant:allow-rejoin', {
      sessionId: SESSION_ID,
      participantId: MOUSSA,
    });
    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledWith(
        'Moussa D. can continue on another device until 14:17.',
      ),
    );
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });

  it('shows the server’s refusal in an error toast', async () => {
    await renderLive(
      () => runningSnapshot(),
      () => ({
        ok: false,
        error: { code: 'NOT_FOUND', message: 'We couldn’t find that.' },
      }),
    );
    await allowRejoin('Fatou S.');
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith('We couldn’t find that.'));
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });

  it('says it didn’t go through when no ack comes in 8 s', async () => {
    await renderLive(
      () => runningSnapshot(),
      async () => {
        throw new AckTimeoutError('participant:allow-rejoin');
      },
    );
    await allowRejoin('Ibrahima N.');
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith('That didn’t go through. Try again.'),
    );
  });

  it('offers it to every student still working, never to one who submitted', async () => {
    await renderLive(() => runningSnapshot());
    for (const name of ['Moussa D.', 'Fatou S.', 'Ibrahima N.']) {
      expect(screen.getByRole('button', { name: `Actions for ${name}` })).toBeTruthy();
    }
    expect(screen.queryByRole('button', { name: 'Actions for Aminata K.' })).toBeNull();
  });

  it('offers it in the lobby too', async () => {
    await renderLive();
    expect(screen.getByRole('button', { name: 'Actions for Aminata K.' })).toBeTruthy();
  });

  it('offers nothing once the exam has ended', async () => {
    const { send } = await renderLive(() => runningSnapshot());
    await send('session:ended', {
      sessionId: SESSION_ID,
      reason: 'teacher',
      serverNow: Date.now(),
    });
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Cancel an unused lobby, a slow end, and a watch that fails
// ---------------------------------------------------------------------------

const CANCEL = 'Cancel session';
const CANCEL_TITLE = 'Cancel this session?';
const ALREADY_CHANGED = {
  ok: false,
  error: { code: 'INVALID_TRANSITION', message: ERROR_MESSAGES.INVALID_TRANSITION },
};

/** An answer the test gives later. */
function deferred() {
  let resolve: (value: unknown) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<unknown>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const endedEvent = () => ({ sessionId: SESSION_ID, reason: 'teacher', serverNow: Date.now() });

describe('LiveView: cancelling the lobby', () => {
  beforeEach(() => mocks.createSocket.mockReset());

  async function openCancel() {
    const ue = userEvent.setup();
    await ue.click(screen.getByRole('button', { name: CANCEL }));
    return { ue, dialog: await screen.findByRole('dialog', { name: CANCEL_TITLE }) };
  }

  it('asks first, and Cancel keeps the lobby', async () => {
    const { emitWithAck } = await renderLive();
    const { ue, dialog } = await openCancel();
    expect(
      within(dialog).getByText(
        'Students in the waiting room will see that this exam is closed. This can’t be undone.',
      ),
    ).toBeTruthy();
    await expectAccessible(dialog);
    await ue.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(commandsSent(emitWithAck)).toEqual([]);
    expect(screen.getByRole('button', { name: 'Start exam' })).toBeTruthy();
  });

  it('ends the session on confirm, then shows Exam ended', async () => {
    const { emitWithAck } = await renderLive(undefined, () => ({
      ok: true,
      data: { submitted: 0 },
    }));
    const { ue, dialog } = await openCancel();
    await ue.click(within(dialog).getByRole('button', { name: CANCEL }));

    expect(commandsSent(emitWithAck)).toEqual(['session:end']);
    expect(await screen.findByRole('heading', { name: 'Exam ended' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: CANCEL })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start exam' })).toBeNull();
    expect(screen.queryByText('482 913')).toBeNull();
  });

  it('shows a failure in the dialog, which stays open', async () => {
    await renderLive(undefined, async () => {
      throw new AckTimeoutError('session:end');
    });
    const { ue, dialog } = await openCancel();
    await ue.click(within(dialog).getByRole('button', { name: CANCEL }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'That didn’t go through. Try again.',
    );
    expect(screen.getByRole('dialog', { name: CANCEL_TITLE })).toBeTruthy();
  });

  it('leaves no Start error behind on the ended page', async () => {
    await renderLive(undefined, (event) =>
      event === 'session:start'
        ? { ok: false, error: { code: 'NO_STUDENTS', message: ERROR_MESSAGES.NO_STUDENTS } }
        : { ok: true, data: { submitted: 0 } },
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Start exam' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    const { ue, dialog } = await openCancel();
    await ue.click(within(dialog).getByRole('button', { name: CANCEL }));
    await screen.findByRole('heading', { name: 'Exam ended' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each<[string, Partial<LiveSession>]>([
    ['a running exam', { state: 'running', startedAt: 1, endsAt: Date.now() + FIFTEEN_MIN }],
    ['an ended one', { state: 'ended' }],
    ['a scheduled one', { mode: 'scheduled', state: 'scheduled' }],
  ])('is not offered for %s', async (_name, changes) => {
    await renderLive(() => snapshot([], { ...LIVE_SESSION, ...changes }));
    expect(screen.queryByRole('button', { name: CANCEL })).toBeNull();
  });

  it('closes its dialog when the exam starts from another tab', async () => {
    const { send, emitWithAck } = await renderLive();
    await openCancel();
    await send('session:started', {
      sessionId: SESSION_ID,
      endsAt: Date.now() + FIFTEEN_MIN,
      serverNow: Date.now(),
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(commandsSent(emitWithAck)).toEqual([]);
  });
});

describe('LiveView: an end that takes long', () => {
  beforeEach(() => {
    mocks.createSocket.mockReset();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  const click = (element: HTMLElement) => act(async () => element.click());
  const confirmButton = () =>
    within(screen.getByRole('dialog')).getByRole('button', {
      name: 'End exam now',
    }) as HTMLButtonElement;

  async function confirmEnd() {
    const answer = deferred();
    const view = await renderLive(
      () => runningSnapshot(),
      () => answer.promise,
    );
    await click(screen.getByRole('button', { name: 'End exam now' }));
    await click(confirmButton());
    return { ...view, answer };
  }

  it('keeps the dialog busy until an ack that comes after 20 s', async () => {
    const { answer } = await confirmEnd();
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(confirmButton().disabled).toBe(true);
    expect(confirmButton().getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByRole('alert')).toBeNull();

    await act(async () => answer.resolve({ ok: true, data: { submitted: 300 } }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Exam ended' })).toBeTruthy();
  });

  it.each<[string, (answer: ReturnType<typeof deferred>) => void]>([
    ['refused as already ended', (answer) => answer.resolve(ALREADY_CHANGED)],
    ['never answered', (answer) => answer.reject(new AckTimeoutError('session:end'))],
  ])('moves on at session:ended, with no error when the command is %s', async (_name, finish) => {
    const { answer, send } = await confirmEnd();
    await send('session:ended', endedEvent());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Exam ended' })).toBeTruthy();
    await act(async () => finish(answer));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows no error when the session had already ended, and asks for its state', async () => {
    let session = runningSession();
    const { emitWithAck } = await renderLive(
      () => runningSnapshot(session),
      () => {
        session = { ...session, state: 'ended' };
        return ALREADY_CHANGED;
      },
    );
    await click(screen.getByRole('button', { name: 'End exam now' }));
    await click(confirmButton());
    expect(emitWithAck.mock.calls.filter(([event]) => event === 'live:watch')).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'Exam ended' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('opens the dialog again with the error when it was closed meanwhile', async () => {
    const { answer } = await confirmEnd();
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => answer.reject(new AckTimeoutError('session:end')));
    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe(
      'That didn’t go through. Try again.',
    );
  });
});

describe('LiveView: a watch that fails', () => {
  beforeEach(() => {
    mocks.createSocket.mockReset();
    vi.useFakeTimers();
    // No jitter, so the waits are exact.
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const RECONNECTING = 'Reconnecting…';
  const refusal = (code: 'RATE_LIMITED' | 'INTERNAL_ERROR' | 'NOT_FOUND'): WatchAck => ({
    ok: false,
    error: { code, message: ERROR_MESSAGES[code] },
  });
  const watches = (emit: ReturnType<typeof vi.fn>) =>
    emit.mock.calls.filter(([event]) => event === 'live:watch').length;
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  /** A view with its snapshot, whose watch after a reconnect gets `answers.next`. */
  async function reconnected(next: () => WatchAck | Promise<WatchAck>) {
    const answers = { next: (): WatchAck | Promise<WatchAck> => snapshot() };
    const view = await renderLive(() => answers.next());
    answers.next = next;
    await view.disconnect();
    await view.connect();
    return { ...view, answers };
  }

  it.each<[string, () => WatchAck | Promise<WatchAck>]>([
    ['no ack', () => Promise.reject(new AckTimeoutError('live:watch'))],
    ['RATE_LIMITED', () => refusal('RATE_LIMITED')],
    ['INTERNAL_ERROR', () => refusal('INTERNAL_ERROR')],
  ])('says Reconnecting… and watches again until it works, after %s', async (_name, next) => {
    const { answers, emitWithAck } = await reconnected(next);
    expect(watches(emitWithAck)).toBe(2);
    expect(screen.getByText(RECONNECTING)).toBeTruthy();
    expect(names()).toEqual(['Aminata K.', 'Moussa D.']);

    answers.next = () => snapshot([rosterRow(4, { name: 'Awa B.' })]);
    await wait(2_000);
    expect(watches(emitWithAck)).toBe(3);
    expect(screen.queryByText(RECONNECTING)).toBeNull();
    expect(names()).toEqual(['Awa B.']);

    await wait(60_000);
    expect(watches(emitWithAck)).toBe(3);
  });

  it('waits 2, 4, 8, then 10 s each time', async () => {
    const { emitWithAck } = await reconnected(() => refusal('INTERNAL_ERROR'));
    let expected = 2;
    for (const delay of [2_000, 4_000, 8_000, 10_000, 10_000]) {
      await wait(delay - 1);
      expect(watches(emitWithAck)).toBe(expected);
      await wait(1);
      expect(watches(emitWithAck)).toBe(++expected);
      expect(screen.getByText(RECONNECTING)).toBeTruthy();
    }
  });

  it('stops while disconnected: the next connection watches, starting over at 2 s', async () => {
    const { emitWithAck, disconnect, connect } = await reconnected(() => refusal('INTERNAL_ERROR'));
    await wait(2_000);
    expect(watches(emitWithAck)).toBe(3);
    await disconnect();
    await wait(60_000);
    expect(watches(emitWithAck)).toBe(3);
    // Only the banner of a lost connection.
    expect(screen.getByText('Connection lost, reconnecting…')).toBeTruthy();
    expect(screen.queryByText(RECONNECTING)).toBeNull();

    await connect();
    expect(watches(emitWithAck)).toBe(4);
    await wait(2_000);
    expect(watches(emitWithAck)).toBe(5);
  });

  it('stops when the session is not found any more', async () => {
    const { answers, emitWithAck } = await reconnected(() => refusal('INTERNAL_ERROR'));
    answers.next = () => refusal('NOT_FOUND');
    await wait(60_000);
    expect(watches(emitWithAck)).toBe(3);
    expect(screen.getByRole('heading', { name: ERROR_MESSAGES.NOT_FOUND })).toBeTruthy();
    expect(screen.queryByText(RECONNECTING)).toBeNull();
  });

  it('stops when the page closes', async () => {
    const { emitWithAck, unmount } = await reconnected(() => refusal('INTERNAL_ERROR'));
    unmount();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(watches(emitWithAck)).toBe(2);
  });

  it('ignores the failure of an older watch', async () => {
    const older = deferred();
    const { answers, emitWithAck, disconnect, connect } = await reconnected(
      () => older.promise as Promise<WatchAck>,
    );
    answers.next = () => snapshot();
    await disconnect();
    await connect();
    await act(async () => older.reject(new AckTimeoutError('live:watch')));
    expect(screen.queryByText(RECONNECTING)).toBeNull();
    await wait(60_000);
    expect(watches(emitWithAck)).toBe(3);
  });

  it('keeps the error card when the first load fails, and recovers by itself', async () => {
    let answer = refusal('INTERNAL_ERROR');
    const { emitWithAck } = await renderLive(() => answer);
    expect(screen.getByText('We couldn’t load the live classroom')).toBeTruthy();
    expect(screen.queryByText(RECONNECTING)).toBeNull();
    answer = snapshot();
    await wait(2_000);
    expect(watches(emitWithAck)).toBe(2);
    expect(names()).toEqual(['Aminata K.', 'Moussa D.']);
  });

  it('Try again on the error card replaces the retry that was waiting', async () => {
    let answer = refusal('INTERNAL_ERROR');
    const { emitWithAck } = await renderLive(() => answer);
    answer = snapshot();
    await act(async () => screen.getByRole('button', { name: 'Try again' }).click());
    expect(names()).toEqual(['Aminata K.', 'Moussa D.']);
    await wait(60_000);
    expect(watches(emitWithAck)).toBe(2);
  });
});
