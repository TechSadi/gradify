import type { SessionState } from '../types/realtime';

/** The tabs of the sessions page, in order (docs/design/DESIGN-NOTES.md, row 14). */
export const SESSION_TABS = ['live', 'upcoming', 'past'] as const;
export type SessionTab = (typeof SESSION_TABS)[number];

const TAB_BY_STATE = {
  // Live now: students can be in it, including a lobby waiting for Start.
  lobby: 'live',
  running: 'live',
  paused: 'live',
  open: 'live',
  scheduled: 'upcoming',
  ended: 'past',
} as const satisfies Record<SessionState, SessionTab>;

/** The tab a session is listed under, from its effective state. */
export const sessionTabOf = (state: SessionState): SessionTab => TAB_BY_STATE[state];

/** An ISO date-time, as GET /api/sessions sends it, or epoch milliseconds, as sockets do. */
type SessionTime = string | number | null;

export interface SessionTimes {
  state: SessionState;
  opensAt: SessionTime;
  closesAt: SessionTime;
  endsAt: SessionTime;
}

/**
 * When the session next changes tab or state on its own (epoch milliseconds): the next
 * `opensAt`, `closesAt` or `endsAt` still ahead of `now`, else null. A lobby waits for the
 * teacher, a pause stops the clock and an ended session stays ended, so those have none.
 */
export function nextBoundary(session: SessionTimes, now: number): number | null {
  const { state } = session;
  const candidates =
    state === 'running'
      ? [session.endsAt]
      : state === 'scheduled' || state === 'open'
        ? [session.opensAt, session.closesAt]
        : [];
  const ahead = candidates
    .map((time) => (typeof time === 'string' ? Date.parse(time) : (time ?? Number.NaN)))
    .filter((time) => time > now);
  return ahead.length > 0 ? Math.min(...ahead) : null;
}
