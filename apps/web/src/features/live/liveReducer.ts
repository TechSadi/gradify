import type { LiveSession, RosterRow, SessionCounts, SessionEndReason } from '@gradify/shared';

// The teacher's live view as plain state (docs/SOCKET-EVENTS.md, Events: live classroom).
// live:watch gives a snapshot, roster:update sends only the rows that changed, and a reconnect
// watches again and replaces everything with the new snapshot. session:started / paused /
// resumed / ended (and the command acks) move the session's state.

export interface LiveState {
  status: 'loading' | 'ready' | 'not-found' | 'error';
  session: LiveSession | null;
  counts: SessionCounts | null;
  /** In join order. */
  roster: RosterRow[];
  connected: boolean;
  /** Safe to show, when status is 'error'. */
  error: string | null;
  /** Why the session ended, when this page saw it end. */
  endedReason: SessionEndReason | null;
}

export type LiveAction =
  | { type: 'snapshot'; session: LiveSession; counts: SessionCounts; roster: readonly RosterRow[] }
  | { type: 'update'; sessionId: string; counts: SessionCounts; rows: readonly RosterRow[] }
  | { type: 'notFound' }
  | { type: 'failed'; message: string }
  | { type: 'connection'; connected: boolean }
  | { type: 'sessionStarted'; sessionId: string; endsAt: number; serverNow: number }
  | { type: 'sessionPaused'; sessionId: string; pausedAt: number }
  | { type: 'sessionResumed'; sessionId: string; endsAt: number }
  | { type: 'sessionEnded'; sessionId: string; reason: SessionEndReason };

export const INITIAL_LIVE_STATE: LiveState = {
  status: 'loading',
  session: null,
  counts: null,
  roster: [],
  connected: false,
  error: null,
  endedReason: null,
};

const byJoinTime = (a: RosterRow, b: RosterRow) =>
  a.joinedAt - b.joinedAt || a.participantId.localeCompare(b.participantId);

function merge(roster: RosterRow[], rows: readonly RosterRow[]): RosterRow[] {
  const changed = new Map(rows.map((row) => [row.participantId, row]));
  const merged = roster.map((row) => {
    const next = changed.get(row.participantId);
    if (!next) return row;
    changed.delete(row.participantId);
    return next;
  });
  return [...merged, ...changed.values()].sort(byJoinTime);
}

/** Changes the session, once the snapshot is in and while it hasn't ended. */
function withSession(
  state: LiveState,
  sessionId: string,
  change: (session: LiveSession) => Partial<LiveSession>,
): LiveState {
  const { session } = state;
  if (state.status !== 'ready' || !session || session.id !== sessionId) return state;
  if (session.state === 'ended') return state;
  return { ...state, session: { ...session, ...change(session) } };
}

export function liveReducer(state: LiveState, action: LiveAction): LiveState {
  switch (action.type) {
    case 'snapshot':
      return {
        ...state,
        status: 'ready',
        session: action.session,
        counts: action.counts,
        roster: [...action.roster].sort(byJoinTime),
        error: null,
      };
    case 'update':
      // Before the snapshot there is nothing to merge into; the snapshot will have it.
      if (state.status !== 'ready' || state.session?.id !== action.sessionId) return state;
      return { ...state, counts: action.counts, roster: merge(state.roster, action.rows) };
    case 'notFound':
      return { ...INITIAL_LIVE_STATE, status: 'not-found', connected: state.connected };
    case 'failed':
      // After a reconnect the last snapshot is still worth showing; the banner says it's stale.
      if (state.status === 'ready') return state;
      return { ...state, status: 'error', error: action.message };
    case 'connection':
      return { ...state, connected: action.connected };
    case 'sessionStarted':
      // The ack and the event both say so: the first one sets the start time.
      return withSession(state, action.sessionId, (session) => ({
        state: session.state === 'lobby' ? 'running' : session.state,
        startedAt: session.startedAt ?? action.serverNow,
        endsAt: session.state === 'lobby' ? action.endsAt : session.endsAt,
      }));
    case 'sessionPaused':
      return withSession(state, action.sessionId, () => ({
        state: 'paused',
        pausedAt: action.pausedAt,
      }));
    case 'sessionResumed':
      return withSession(state, action.sessionId, () => ({
        state: 'running',
        pausedAt: null,
        endsAt: action.endsAt,
      }));
    case 'sessionEnded': {
      const next = withSession(state, action.sessionId, () => ({ state: 'ended', pausedAt: null }));
      return next === state ? state : { ...next, endedReason: action.reason };
    }
  }
}
