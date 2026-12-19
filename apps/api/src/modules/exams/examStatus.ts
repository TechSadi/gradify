import { effectiveState, type ExamDisplayStatus, type SessionState } from '@gradify/shared';

export interface SessionForStatus {
  state: SessionState;
  opensAt: Date | null;
  closesAt: Date | null;
  endsAt: Date | null;
  createdAt: Date;
}

const STATUS_BY_STATE = {
  // Live: students can be in it now.
  lobby: 'live',
  running: 'live',
  paused: 'live',
  open: 'live',
  scheduled: 'scheduled',
  ended: 'closed',
} as const satisfies Record<SessionState, ExamDisplayStatus>;

const PRIORITY = { live: 0, scheduled: 1, closed: 2 } as const;

/** The state a stored session is really in at `now` (epoch milliseconds). */
export function stateAt(session: SessionForStatus, now: number): SessionState {
  const { state, opensAt, closesAt, endsAt } = session;
  return effectiveState(
    {
      state,
      opensAt: opensAt?.getTime() ?? null,
      closesAt: closesAt?.getTime() ?? null,
      endsAt: endsAt?.getTime() ?? null,
    },
    now,
  );
}

/** Students can be in it now: waiting, answering or inside an open window. */
export const isActive = (state: SessionState): boolean => STATUS_BY_STATE[state] === 'live';

/**
 * The session an exam is shown by: a live one, else the next window to open, else the last one
 * that ended. Of several live or ended ones, the newest.
 */
export function pickSession<S extends SessionForStatus>(
  sessions: readonly S[],
  now: number,
): { session: S; state: SessionState } | null {
  const [first] = sessions
    .map((session) => {
      const state = stateAt(session, now);
      return { session, state, status: STATUS_BY_STATE[state] };
    })
    .sort(
      (a, b) =>
        PRIORITY[a.status] - PRIORITY[b.status] ||
        (a.status === 'scheduled' ? opensAtMs(a.session) - opensAtMs(b.session) : 0) ||
        b.session.createdAt.getTime() - a.session.createdAt.getTime(),
    );
  return first ? { session: first.session, state: first.state } : null;
}

const opensAtMs = ({ opensAt }: SessionForStatus) => opensAt?.getTime() ?? 0;

/** `state` is that of the picked session. Old sessions are cleaned up, so it may be missing. */
export function statusOf(state: SessionState | undefined, published: boolean): ExamDisplayStatus {
  if (state) return STATUS_BY_STATE[state];
  return published ? 'closed' : 'draft';
}
