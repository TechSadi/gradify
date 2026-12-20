import { ERROR_MESSAGES, type IntegrityEventType, type RosterRow } from '@gradify/shared';
import { formatCount } from '@/lib/format';

// The live classroom. Copy from the mockup: docs/design/Gradify interactive ui design.html,
// tpl-Live / tpl-LiveMobile (Lobby state), and DESIGN-NOTES 4.7.

export const LIVE = {
  page: 'Live classroom',
  /** "15 questions · 15 min · Live classroom" */
  meta: (questions: number, minutes: number) =>
    `${formatCount(questions, 'question')} · ${minutes} min · Live classroom`,
  start: 'Start exam',
  join: {
    /** "Go to <b>gradify.app/join</b> and enter": the address comes from APP_URL. */
    before: 'Go to',
    after: 'and enter',
    noAccount: 'No account needed. Just type your name.',
    qr: 'QR code to join',
    /** The noun after the big number: "38 students joined". */
    joined: (count: number) => (count === 1 ? 'student joined' : 'students joined'),
  },
  roster: {
    title: 'Joined so far',
    columns: {
      number: '#',
      student: 'Student',
      joined: 'Joined',
      status: 'Status',
      progress: 'Progress',
      monitoring: 'Monitoring',
    },
    /** Shared copy: the mockups have no empty roster. */
    empty: ERROR_MESSAGES.NO_STUDENTS,
    showing: (shown: number, total: number) =>
      `Showing ${shown.toLocaleString('en')} of ${formatCount(total, 'student')}`,
    showAll: 'Show all',
    /** Not in the mockups: folds the list back after Show all. */
    showFewer: 'Show fewer',
    noProgress: '—',
    noFlags: 'None',
  },
  status: {
    waiting: 'Waiting',
    answering: 'Answering',
    submitted: 'Submitted',
    /** Not in the mockups: no socket for 10 s (decided in step 3.1). */
    disconnected: 'Disconnected',
  } satisfies Record<RosterRow['status'], string>,
  /** The mockups show "Left the tab" and "Exited full screen"; the others are not drawn. */
  flags: {
    tab_hidden: 'Left the tab',
    window_blur: 'Left the window',
    fullscreen_exit: 'Exited full screen',
    fullscreen_unsupported: 'No full screen',
    copy_blocked: 'Tried to copy',
    paste_blocked: 'Tried to paste',
    context_menu_blocked: 'Opened the menu',
    multiple_devices: 'Another device',
    reconnected: 'Reconnected',
  } satisfies Record<IntegrityEventType, string>,
  /** Not in the mockups: a flag count without a last flag. */
  flagged: 'Flagged',
  loading: 'Loading the live classroom…',
  notFound: {
    title: ERROR_MESSAGES.NOT_FOUND,
    body: 'This session doesn’t exist, or it belongs to another teacher.',
  },
  loadFailed: 'We couldn’t load the live classroom',
} as const;
