import {
  LOBBY_COUNT_INTERVAL_MS,
  ROSTER_BATCH_MS,
  type RosterRow,
  type ServerEventName,
} from '@gradify/shared';
import { Logger } from '@nestjs/common';
import type { LiveRoster, LiveService } from '../modules/live/live.service';
import { countRoster } from '../modules/live/live.serializer';
import type { Presence, PresenceListener } from './presence';
import { ROSTER_RETRY_MS, RosterBatcher } from './rosterBatcher';
import type { SocketHub } from './socketHub';

const S1 = 'session-1';
const S2 = 'session-2';

const row = (participantId: string, status: RosterRow['status'] = 'waiting'): RosterRow => ({
  participantId,
  name: participantId,
  joinedAt: 0,
  status,
  answered: 0,
  total: 3,
  score: null,
  submittedAt: null,
  flagCount: 0,
  lastFlag: null,
  noFullscreen: false,
});

interface Sent {
  at: number;
  room: string;
  event: ServerEventName;
  payload: unknown;
}

describe('RosterBatcher', () => {
  let start: number;
  let sent: Sent[];
  let rosters: Map<string, LiveRoster | null>;
  let loadRoster: jest.Mock<Promise<LiveRoster | null>, [string]>;
  let listeners: PresenceListener[];
  let batcher: RosterBatcher;
  let logError: jest.SpyInstance;
  /** What sending an event throws, if anything. */
  let sendError: Error | null;

  const roster = (sessionId: string, rows: RosterRow[], extra: Partial<LiveRoster> = {}) => {
    rosters.set(sessionId, {
      sessionId,
      mode: 'live',
      state: 'lobby',
      counts: countRoster(rows),
      rows,
      ...extra,
    });
  };
  const elapsed = () => Date.now() - start;
  const of = (event: ServerEventName) => sent.filter((item) => item.event === event);

  beforeEach(() => {
    jest.useFakeTimers();
    start = Date.now();
    logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    sent = [];
    sendError = null;
    rosters = new Map();
    listeners = [];
    loadRoster = jest.fn((sessionId: string) => Promise.resolve(rosters.get(sessionId) ?? null));
    const emitter = (room: string) => ({
      emit: (event: ServerEventName, payload: unknown) => {
        if (sendError) throw sendError;
        sent.push({ at: elapsed(), room, event, payload });
      },
    });
    const hub = {
      toSessionTeachers: (id: string) => emitter(`session:${id}:teacher`),
      toSessionStudents: (id: string) => emitter(`session:${id}:students`),
    } as unknown as SocketHub;
    const presence = {
      onChange: (listener: PresenceListener) => {
        listeners.push(listener);
        return () => undefined;
      },
    } as unknown as Presence;
    batcher = new RosterBatcher({ loadRoster } as unknown as LiveService, hub, presence);
    batcher.onModuleInit();
  });
  afterEach(() => {
    batcher.stop();
    jest.useRealTimers();
    logError.mockRestore();
  });

  it('flushes the first change after a quiet time in under 100 ms', async () => {
    roster(S1, [row('a')]);

    batcher.queue(S1, 'a');
    await jest.advanceTimersByTimeAsync(99);

    const updates = of('roster:update');
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      room: `session:${S1}:teacher`,
      payload: { sessionId: S1, counts: { joined: 1, waiting: 1 }, rows: [row('a')] },
    });
  });

  it('sends a burst as one roster:update holding only the changed rows', async () => {
    roster(S1, [row('a'), row('b'), row('c'), row('d')]);

    batcher.queue(S1, 'a');
    batcher.queue(S1, 'b');
    batcher.queue(S1, 'a');
    batcher.queue(S1, 'c');
    await jest.advanceTimersByTimeAsync(ROSTER_BATCH_MS);

    const updates = of('roster:update');
    expect(updates).toHaveLength(1);
    expect(updates[0]?.payload).toEqual({
      sessionId: S1,
      counts: countRoster([row('a'), row('b'), row('c'), row('d')]),
      rows: [row('a'), row('b'), row('c')],
    });
    expect(loadRoster).toHaveBeenCalledTimes(1);
  });

  it('holds the next changes until a second after the last flush', async () => {
    roster(S1, [row('a'), row('b'), row('c')]);
    batcher.queue(S1, 'a');
    await jest.advanceTimersByTimeAsync(100);
    const first = of('roster:update')[0]?.at ?? 0;

    batcher.queue(S1, 'b');
    await jest.advanceTimersByTimeAsync(300);
    batcher.queue(S1, 'c');
    await jest.advanceTimersByTimeAsync(first + ROSTER_BATCH_MS - elapsed() - 1);
    expect(of('roster:update')).toHaveLength(1);

    await jest.advanceTimersByTimeAsync(1);
    const updates = of('roster:update');
    expect(updates).toHaveLength(2);
    expect(updates[1]?.at).toBe(first + ROSTER_BATCH_MS);
    expect((updates[1]?.payload as { rows: RosterRow[] }).rows).toEqual([row('b'), row('c')]);
  });

  it('never sends more than one roster:update a second under steady changes', async () => {
    roster(S1, [row('a')]);

    for (let i = 0; i < 50; i++) {
      batcher.queue(S1, 'a');
      await jest.advanceTimersByTimeAsync(100);
    }

    const times = of('roster:update').map(({ at }) => at);
    expect(times.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < times.length; i++) {
      expect((times[i] ?? 0) - (times[i - 1] ?? 0)).toBeGreaterThanOrEqual(ROSTER_BATCH_MS);
    }
  });

  it('batches each session on its own', async () => {
    roster(S1, [row('a')]);
    roster(S2, [row('x')]);

    batcher.queue(S1, 'a');
    batcher.queue(S2, 'x');
    await jest.advanceTimersByTimeAsync(100);

    expect(of('roster:update').map(({ room }) => room)).toEqual([
      `session:${S1}:teacher`,
      `session:${S2}:teacher`,
    ]);
  });

  it('queues a change when presence reports one', async () => {
    roster(S1, [row('a', 'disconnected')]);

    for (const listener of listeners) listener(S1, 'a');
    await jest.advanceTimersByTimeAsync(100);

    expect(of('roster:update')).toHaveLength(1);
  });

  describe('lobby:count', () => {
    it('tells the students how many are waiting in a live lobby', async () => {
      roster(S1, [row('a'), row('b'), row('c', 'disconnected')]);

      batcher.queue(S1, 'a');
      await jest.advanceTimersByTimeAsync(100);

      expect(of('lobby:count')).toEqual([
        {
          at: expect.any(Number) as number,
          room: `session:${S1}:students`,
          event: 'lobby:count',
          payload: { sessionId: S1, waiting: 2 },
        },
      ]);
    });

    it('sends it at most once every 2 s, ending with the latest count', async () => {
      roster(S1, [row('a')]);
      batcher.queue(S1, 'a');
      await jest.advanceTimersByTimeAsync(100);
      const first = of('lobby:count')[0]?.at ?? 0;

      roster(S1, [row('a'), row('b')]);
      batcher.queue(S1, 'b');
      await jest.advanceTimersByTimeAsync(ROSTER_BATCH_MS);
      // The roster went out, the count waits.
      expect(of('roster:update')).toHaveLength(2);
      expect(of('lobby:count')).toHaveLength(1);

      await jest.advanceTimersByTimeAsync(first + LOBBY_COUNT_INTERVAL_MS - elapsed());
      const counts = of('lobby:count');
      expect(counts).toHaveLength(2);
      expect(counts[1]).toMatchObject({
        at: first + LOBBY_COUNT_INTERVAL_MS,
        payload: { sessionId: S1, waiting: 2 },
      });

      await jest.advanceTimersByTimeAsync(LOBBY_COUNT_INTERVAL_MS * 3);
      expect(of('lobby:count')).toHaveLength(2);
    });

    it('is not sent for a scheduled session', async () => {
      roster(S1, [row('a')], { mode: 'scheduled', state: 'open' });

      batcher.queue(S1, 'a');
      await jest.advanceTimersByTimeAsync(100);

      expect(of('roster:update')).toHaveLength(1);
      expect(of('lobby:count')).toEqual([]);
    });

    it('is not sent once a live exam has started', async () => {
      roster(S1, [row('a', 'answering')], { state: 'running' });

      batcher.queue(S1, 'a');
      await jest.advanceTimersByTimeAsync(100);

      expect(of('lobby:count')).toEqual([]);
    });
  });

  it('sends nothing for a session that is gone', async () => {
    batcher.queue(S1, 'a');
    await jest.advanceTimersByTimeAsync(ROSTER_BATCH_MS);

    expect(sent).toEqual([]);
  });

  it('logs a failed flush and keeps working', async () => {
    roster(S1, [row('a')]);
    loadRoster.mockRejectedValueOnce(new Error('db down'));

    batcher.queue(S1, 'a');
    await jest.advanceTimersByTimeAsync(100);
    expect(logError).toHaveBeenCalled();
    expect(sent).toEqual([]);

    batcher.queue(S1, 'a');
    await jest.advanceTimersByTimeAsync(ROSTER_BATCH_MS);
    expect(of('roster:update')).toHaveLength(1);
  });

  describe('when loading the roster fails', () => {
    const rowIds = () =>
      of('roster:update').map(({ payload }) =>
        (payload as { rows: RosterRow[] }).rows.map(({ participantId }) => participantId),
      );

    it('sends the changes after a pause, with no new change needed', async () => {
      roster(S1, [row('a'), row('b'), row('c')]);
      loadRoster.mockRejectedValueOnce(new Error('db down'));

      batcher.queue(S1, 'a');
      batcher.queue(S1, 'b');
      await jest.advanceTimersByTimeAsync(ROSTER_RETRY_MS);
      expect(loadRoster).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(100);

      expect(rowIds()).toEqual([['a', 'b']]);
      await jest.advanceTimersByTimeAsync(ROSTER_RETRY_MS * 3);
      expect(loadRoster).toHaveBeenCalledTimes(2);
      expect(batcher.trackedSessions()).toBe(0);
    });

    it('waits the pause between tries while the database stays down', async () => {
      roster(S1, [row('a')]);
      loadRoster.mockRejectedValue(new Error('db down'));

      batcher.queue(S1, 'a');
      await jest.advanceTimersByTimeAsync(ROSTER_RETRY_MS * 3 + 100);

      expect(loadRoster).toHaveBeenCalledTimes(4);
    });

    it('sends a change queued during the pause together with the failed ones, once', async () => {
      roster(S1, [row('a'), row('b')]);
      loadRoster.mockRejectedValueOnce(new Error('db down'));
      batcher.queue(S1, 'a');
      await jest.advanceTimersByTimeAsync(100);

      batcher.queue(S1, 'b');
      await jest.advanceTimersByTimeAsync(ROSTER_RETRY_MS * 3);

      expect(rowIds()).toEqual([['a', 'b']]);
      expect(loadRoster).toHaveBeenCalledTimes(2);
    });

    it('merges a change that arrived while the failing load was running', async () => {
      roster(S1, [row('a'), row('b')]);
      let fail: (error: Error) => void = () => undefined;
      loadRoster.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
      batcher.queue(S1, 'a');
      await jest.advanceTimersByTimeAsync(100);

      batcher.queue(S1, 'b');
      fail(new Error('db down'));
      await jest.advanceTimersByTimeAsync(ROSTER_RETRY_MS * 3);

      expect(rowIds()).toEqual([['a', 'b']]);
      expect(loadRoster).toHaveBeenCalledTimes(2);
    });

    it('does not try again after stop, even when the load fails after it', async () => {
      let fail: (error: Error) => void = () => undefined;
      loadRoster.mockRejectedValueOnce(new Error('db down'));
      loadRoster.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
      batcher.queue(S1, 'a');
      await jest.advanceTimersByTimeAsync(100);
      batcher.queue(S2, 'x');
      await jest.advanceTimersByTimeAsync(100);

      batcher.stop();
      fail(new Error('db down'));
      await jest.advanceTimersByTimeAsync(ROSTER_RETRY_MS * 3);

      expect(loadRoster).toHaveBeenCalledTimes(2);
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  it('logs a failed send without sending it again, and keeps working', async () => {
    roster(S1, [row('a')]);
    sendError = new Error('cannot encode');

    batcher.queue(S1, 'a');
    await jest.advanceTimersByTimeAsync(ROSTER_RETRY_MS * 3);
    expect(logError).toHaveBeenCalledTimes(1);
    expect(loadRoster).toHaveBeenCalledTimes(1);

    sendError = null;
    batcher.queue(S1, 'a');
    await jest.advanceTimersByTimeAsync(100);
    expect(of('roster:update')).toHaveLength(1);
  });

  it('keeps changes that arrive during a flush for the next one', async () => {
    roster(S1, [row('a'), row('b')]);
    let release: () => void = () => undefined;
    loadRoster.mockImplementationOnce(
      (sessionId) =>
        new Promise((resolve) => {
          release = () => resolve(rosters.get(sessionId) ?? null);
        }),
    );

    batcher.queue(S1, 'a');
    await jest.advanceTimersByTimeAsync(100);
    batcher.queue(S1, 'b');
    release();
    await jest.advanceTimersByTimeAsync(ROSTER_BATCH_MS);

    const rows = of('roster:update').map(({ payload }) =>
      (payload as { rows: RosterRow[] }).rows.map(({ participantId }) => participantId),
    );
    expect(rows).toEqual([['a'], ['b']]);
  });

  it('forgets a quiet session, leaving no timer behind', async () => {
    roster(S1, [row('a')]);

    batcher.queue(S1, 'a');
    await jest.advanceTimersByTimeAsync(LOBBY_COUNT_INTERVAL_MS * 2);

    expect(jest.getTimerCount()).toBe(0);
    expect(batcher.trackedSessions()).toBe(0);
  });

  it('clears every timer when stopped', () => {
    roster(S1, [row('a')]);
    batcher.queue(S1, 'a');

    batcher.stop();
    batcher.queue(S1, 'a');

    expect(jest.getTimerCount()).toBe(0);
  });
});
