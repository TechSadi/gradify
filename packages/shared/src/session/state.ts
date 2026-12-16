import type { LiveSession, SessionState } from '../types/realtime';

/**
 * The state a session is really in at `now`. The stored state is only updated on the next access
 * or sweep after a boundary, so every read goes through here. Times are epoch milliseconds.
 */
export function effectiveState(
  session: Pick<LiveSession, 'state' | 'opensAt' | 'closesAt' | 'endsAt'>,
  now: number,
): SessionState {
  const { state, opensAt, closesAt, endsAt } = session;
  const reached = (time: number | null) => time !== null && now >= time;

  switch (state) {
    case 'running':
      return reached(endsAt) ? 'ended' : 'running';
    case 'scheduled':
    case 'open':
      if (reached(closesAt)) return 'ended';
      return reached(opensAt) ? 'open' : state;
    // The teacher starts a lobby, and the clock stands still during a pause.
    case 'lobby':
    case 'paused':
    case 'ended':
      return state;
  }
}
