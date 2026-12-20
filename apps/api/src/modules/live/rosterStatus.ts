import type { AttemptStatus, RosterRow } from '@gradify/shared';

/**
 * A student's status in the teacher's roster. Submitted wins over presence; otherwise a student
 * with no socket for the grace (realtime/presence.ts) is disconnected, whether they were waiting
 * in the lobby or answering.
 */
export function rosterStatus(
  attempt: AttemptStatus | null,
  connected: boolean,
): RosterRow['status'] {
  if (attempt === 'submitted') return 'submitted';
  if (!connected) return 'disconnected';
  return attempt === 'in_progress' ? 'answering' : 'waiting';
}
