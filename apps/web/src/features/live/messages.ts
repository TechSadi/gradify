import { ERROR_MESSAGES, type IntegrityEventType, type RosterRow } from '@gradify/shared';
import { formatCount } from '@/lib/format';

// The live classroom. Copy from the mockup: docs/design/Gradify interactive ui design.html,
// tpl-Live / tpl-LiveMobile (Lobby and Running states), and DESIGN-NOTES 4.7. Copy the mockups
// don't have (Pause, Resume, the End dialog, Exam ended) was decided in step 3.2.

export const LIVE = {
  page: 'Live classroom',
  /** "15 questions · 15 min · Live classroom" */
  meta: (questions: number, minutes: number, about: string) =>
    `${formatCount(questions, 'question')} · ${minutes} min · ${about}`,
  /** The end of that line for a scheduled exam. Not in the mockups (step 3.5). */
  scheduled: {
    opens: (time: string) => `Opens ${time}`,
    openUntil: (time: string) => `Open until ${time}`,
    ended: 'Scheduled exam',
  },
  start: 'Start exam',
  cancel: 'Cancel session',
  running: {
    timeLeft: 'Time left',
    /** "<b>21</b> of 38 submitted": the number is drawn bigger. */
    submittedOf: (total: number) => `of ${total.toLocaleString('en')} submitted`,
    /** "17 still working · 1 flagged". The mockup says "left the tab"; flags are more than that. */
    working: (working: number, flagged: number) =>
      `${working.toLocaleString('en')} still working · ${flagged.toLocaleString('en')} flagged`,
    /** Not in the mockups (step 3.2). */
    pause: 'Pause',
    resume: 'Resume',
    paused: 'Paused',
    end: 'End exam now',
  },
  /** Not in the mockups (step 3.2): asked before End exam now. */
  endDialog: {
    title: 'End the exam now?',
    body: 'Everyone still working is submitted with the answers they’ve saved. This can’t be undone.',
    confirm: 'End exam now',
  },
  /** Not in the mockups: ends a live session nobody has started. */
  cancelDialog: {
    title: 'Cancel this session?',
    body: 'Students in the waiting room will see that this exam is closed. This can’t be undone.',
    confirm: 'Cancel session',
  },
  /** Not in the mockups (step 3.2). */
  ended: {
    title: 'Exam ended',
    results: 'See results',
  },
  /** A command with no ack in 8 s, or 60 s for End (docs/SOCKET-EVENTS.md, Acknowledgements). */
  commandTimeout: 'That didn’t go through. Try again.',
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
    /** Once the exam has started, as in the mockup. */
    runningTitle: 'Students',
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
    /** Once the session has ended (step 3.8). */
    emptyEnded: 'No students joined this session.',
    showing: (shown: number, total: number) =>
      `Showing ${shown.toLocaleString('en')} of ${formatCount(total, 'student')}`,
    showAll: 'Show all',
    /** Not in the mockups: folds the list back after Show all. */
    showFewer: 'Show fewer',
    noProgress: '—',
    noFlags: 'None',
    /** Step 3.3: the Joined column shows the submit time once a student has submitted. */
    submittedAt: (time: string) => `Submitted ${time}`,
    /** Not in the mockups (step 3.3): the row menu, read only by screen readers in the header. */
    actions: 'Actions',
    actionsFor: (name: string) => `Actions for ${name}`,
  },
  /** Not in the mockups (step 3.3): the row menu's item and its toasts. */
  rejoin: {
    action: 'Let them continue on another device',
    allowed: (name: string, time: string) =>
      `${name} can continue on another device until ${time}.`,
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
  /** Not in the mockups (step 6.2): under the roster once the exam has started. */
  flagNote: 'Flags are signals, not proof.',
  loading: 'Loading the live classroom…',
  notFound: {
    title: ERROR_MESSAGES.NOT_FOUND,
    body: 'This session doesn’t exist, or it belongs to another teacher.',
  },
  loadFailed: 'We couldn’t load the live classroom',
} as const;
