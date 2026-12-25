import type { SessionMode, SessionState } from '@gradify/shared';

// Names used by every export format (the workbook and the PDF report).

/** The Results page's names for the modes. */
export const MODE_LABELS: Record<SessionMode, string> = {
  live: 'Live classroom',
  scheduled: 'Scheduled',
};

export const STATE_LABELS: Record<SessionState, string> = {
  lobby: 'Lobby',
  running: 'Running',
  paused: 'Paused',
  scheduled: 'Scheduled',
  open: 'Open',
  ended: 'Ended',
};
