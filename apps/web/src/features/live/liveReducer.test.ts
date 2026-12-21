import { describe, expect, it } from 'vitest';
import { counts, LIVE_SESSION, rosterRow, SESSION_ID } from './liveFixtures';
import { INITIAL_LIVE_STATE, liveReducer, type LiveState } from './liveReducer';

const snapshot = (roster = [rosterRow(1), rosterRow(2)], joined = roster.length) =>
  ({
    type: 'snapshot',
    session: LIVE_SESSION,
    counts: counts({ joined, waiting: joined }),
    roster,
  }) as const;

const ready = (roster = [rosterRow(1), rosterRow(2)]): LiveState =>
  liveReducer(INITIAL_LIVE_STATE, snapshot(roster));

describe('liveReducer', () => {
  it('starts loading', () => {
    expect(INITIAL_LIVE_STATE).toMatchObject({
      status: 'loading',
      session: null,
      counts: null,
      roster: [],
    });
  });

  it('takes the snapshot as it is', () => {
    const state = ready();
    expect(state.status).toBe('ready');
    expect(state.session).toBe(LIVE_SESSION);
    expect(state.counts).toEqual(counts({ joined: 2, waiting: 2 }));
    expect(state.roster.map((row) => row.name)).toEqual(['Student 1', 'Student 2']);
  });

  it('sorts the snapshot by join time', () => {
    const state = ready([rosterRow(3), rosterRow(1), rosterRow(2)]);
    expect(state.roster.map((row) => row.name)).toEqual(['Student 1', 'Student 2', 'Student 3']);
  });

  it('merges an update: changed rows replaced in place, new rows added by join time', () => {
    const state = liveReducer(ready([rosterRow(1), rosterRow(3)]), {
      type: 'update',
      sessionId: SESSION_ID,
      counts: counts({ joined: 3, waiting: 2, disconnected: 1 }),
      rows: [rosterRow(2), rosterRow(3, { status: 'disconnected' })],
    });
    expect(state.roster.map((row) => [row.name, row.status])).toEqual([
      ['Student 1', 'waiting'],
      ['Student 2', 'waiting'],
      ['Student 3', 'disconnected'],
    ]);
  });

  it('replaces the counts with the update’s', () => {
    const next = counts({ joined: 3, waiting: 1, disconnected: 2 });
    const state = liveReducer(ready(), {
      type: 'update',
      sessionId: SESSION_ID,
      counts: next,
      rows: [rosterRow(3)],
    });
    expect(state.counts).toEqual(next);
  });

  it('ignores an update for another session, or before the snapshot', () => {
    const before = ready();
    const update = {
      type: 'update',
      sessionId: '0193b3c4-5d6e-7f80-8a9b-0000000000ff',
      counts: counts({ joined: 9 }),
      rows: [rosterRow(9)],
    } as const;
    expect(liveReducer(before, update)).toBe(before);
    expect(liveReducer(INITIAL_LIVE_STATE, { ...update, sessionId: SESSION_ID })).toBe(
      INITIAL_LIVE_STATE,
    );
  });

  it('replaces everything with the snapshot after a reconnect', () => {
    const before = ready([rosterRow(1), rosterRow(2), rosterRow(3)]);
    // Student 2 left while the teacher was offline, and Student 4 joined.
    const state = liveReducer(before, snapshot([rosterRow(1), rosterRow(3), rosterRow(4)]));
    expect(state.roster.map((row) => row.name)).toEqual(['Student 1', 'Student 3', 'Student 4']);
    expect(state.counts?.joined).toBe(3);
  });

  it('shows not found, and an error with its message', () => {
    expect(liveReducer(INITIAL_LIVE_STATE, { type: 'notFound' }).status).toBe('not-found');
    expect(
      liveReducer(INITIAL_LIVE_STATE, { type: 'failed', message: 'Something went wrong.' }),
    ).toMatchObject({ status: 'error', error: 'Something went wrong.' });
  });

  it('keeps the roster when a later watch fails, as the view is still useful', () => {
    const state = liveReducer(ready(), { type: 'failed', message: 'Something went wrong.' });
    expect(state.status).toBe('ready');
    expect(state.roster).toHaveLength(2);
  });

  it('is stale from a failed watch until the next snapshot, updates included', () => {
    expect(ready().isStale).toBe(false);
    let state = liveReducer(ready(), { type: 'failed', message: 'Something went wrong.' });
    expect(state.isStale).toBe(true);
    state = liveReducer(state, {
      type: 'update',
      sessionId: SESSION_ID,
      counts: counts({ joined: 3 }),
      rows: [rosterRow(3)],
    });
    expect(state.isStale).toBe(true);
    expect(liveReducer(state, snapshot()).isStale).toBe(false);
  });

  it('is not stale when nothing was shown yet: that is the error state', () => {
    const state = liveReducer(INITIAL_LIVE_STATE, { type: 'failed', message: 'No.' });
    expect(state).toMatchObject({ status: 'error', isStale: false });
  });
});

describe('liveReducer: session commands', () => {
  const ENDS_AT = Date.UTC(2026, 11, 12, 14, 15);

  it('moves to running on session:started, with the end time', () => {
    const state = liveReducer(ready(), {
      type: 'sessionStarted',
      sessionId: SESSION_ID,
      endsAt: ENDS_AT,
      serverNow: ENDS_AT - 900_000,
    });
    expect(state.session).toMatchObject({
      state: 'running',
      endsAt: ENDS_AT,
      startedAt: ENDS_AT - 900_000,
      pausedAt: null,
    });
  });

  it('keeps the first start time when the start ack and the event both arrive', () => {
    let state = liveReducer(ready(), {
      type: 'sessionStarted',
      sessionId: SESSION_ID,
      endsAt: ENDS_AT,
      serverNow: 1_000,
    });
    state = liveReducer(state, {
      type: 'sessionStarted',
      sessionId: SESSION_ID,
      endsAt: ENDS_AT,
      serverNow: 2_000,
    });
    expect(state.session?.startedAt).toBe(1_000);
  });

  it('pauses with the server’s pause time, then resumes with the moved end time', () => {
    let state = liveReducer(ready(), {
      type: 'sessionStarted',
      sessionId: SESSION_ID,
      endsAt: ENDS_AT,
      serverNow: 0,
    });
    state = liveReducer(state, { type: 'sessionPaused', sessionId: SESSION_ID, pausedAt: 5_000 });
    expect(state.session).toMatchObject({ state: 'paused', pausedAt: 5_000, endsAt: ENDS_AT });
    state = liveReducer(state, {
      type: 'sessionResumed',
      sessionId: SESSION_ID,
      endsAt: ENDS_AT + 30_000,
    });
    expect(state.session).toMatchObject({
      state: 'running',
      pausedAt: null,
      endsAt: ENDS_AT + 30_000,
    });
  });

  it('ends on session:ended and stays ended', () => {
    let state = liveReducer(ready(), {
      type: 'sessionStarted',
      sessionId: SESSION_ID,
      endsAt: ENDS_AT,
      serverNow: 0,
    });
    state = liveReducer(state, { type: 'sessionPaused', sessionId: SESSION_ID, pausedAt: 5 });
    state = liveReducer(state, { type: 'sessionEnded', sessionId: SESSION_ID, reason: 'teacher' });
    expect(state.session).toMatchObject({ state: 'ended', pausedAt: null });
    expect(state.endedReason).toBe('teacher');
    // A late start ack can't bring an ended session back.
    const after = liveReducer(state, {
      type: 'sessionStarted',
      sessionId: SESSION_ID,
      endsAt: ENDS_AT,
      serverNow: 0,
    });
    expect(after.session?.state).toBe('ended');
  });

  it('ignores session events for another session, or before the snapshot', () => {
    const before = ready();
    const paused = { type: 'sessionPaused', sessionId: 'other', pausedAt: 1 } as const;
    expect(liveReducer(before, paused)).toBe(before);
    expect(liveReducer(INITIAL_LIVE_STATE, { ...paused, sessionId: SESSION_ID })).toBe(
      INITIAL_LIVE_STATE,
    );
  });
});
