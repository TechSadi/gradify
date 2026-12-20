import type { LiveSession, RosterRow, SessionCounts } from '@gradify/shared';

// The teacher's live view as plain state (docs/SOCKET-EVENTS.md, Events: live classroom).
// live:watch gives a snapshot, roster:update sends only the rows that changed, and a reconnect
// watches again and replaces everything with the new snapshot.

export interface LiveState {
  status: 'loading' | 'ready' | 'not-found' | 'error';
  session: LiveSession | null;
  counts: SessionCounts | null;
  /** In join order. */
  roster: RosterRow[];
  connected: boolean;
  /** Safe to show, when status is 'error'. */
  error: string | null;
}

export type LiveAction =
  | { type: 'snapshot'; session: LiveSession; counts: SessionCounts; roster: readonly RosterRow[] }
  | { type: 'update'; sessionId: string; counts: SessionCounts; rows: readonly RosterRow[] }
  | { type: 'notFound' }
  | { type: 'failed'; message: string }
  | { type: 'connection'; connected: boolean };

export const INITIAL_LIVE_STATE: LiveState = {
  status: 'loading',
  session: null,
  counts: null,
  roster: [],
  connected: false,
  error: null,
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
  }
}
