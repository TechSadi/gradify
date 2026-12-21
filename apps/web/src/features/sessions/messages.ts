import type { SessionTab } from '@gradify/shared';

// Sessions copy (docs/design: StyleCSessions, and the LIVE NOW banner of StyleCDashboard). What
// the mockups don't show was decided in step 3.4 (DESIGN-NOTES 2.2, rows 8 and 14).

export const SESSIONS = {
  section: 'Sessions',
  title: 'Live and scheduled sessions',
  newExam: 'New exam',
  tabsLabel: 'Show sessions',
  tabs: {
    live: (count: number | null) => (count === null ? 'Live now' : `Live now (${count})`),
    upcoming: (count: number | null) => (count === null ? 'Upcoming' : `Upcoming (${count})`),
    past: () => 'Past',
  } satisfies Record<SessionTab, (count: number | null) => string>,

  tableLabel: 'Sessions table',
  columns: {
    exam: 'Exam',
    type: 'Type',
    when: 'When',
    code: 'Code',
    students: 'Students',
    actions: 'Actions',
  },
  type: { live: 'Live', scheduled: 'Scheduled' },
  none: '—',

  when: {
    notStarted: 'Not started yet',
    started: (day: string, time: string) => `${day}, started ${time}`,
    openUntil: (date: string) => `Open until ${date}`,
    window: (opens: string, closes: string) => `${opens} to ${closes}`,
    pastStart: (day: string, time: string) => `${day}, ${time}`,
    pastNotStarted: (day: string) => `${day}, not started`,
  },
  students: {
    joined: (count: number) => `${count.toLocaleString('en')} joined`,
    upTo: (count: number) => `Up to ${count.toLocaleString('en')}`,
    submitted: (count: number) => `${count.toLocaleString('en')} submitted`,
  },

  action: {
    copyLink: 'Copy link',
    copied: 'Copied',
    /** Screen readers only, when the link is copied. */
    linkCopied: 'Link copied',
    copyFailed: 'We couldn’t copy the link. Try again.',
    live: 'Open live view',
    results: 'View results',
    runAgain: 'Run again',
    ranAgain: (code: string) => `New session ready. Code ${code}.`,
  },

  banner: {
    listLabel: 'Live sessions',
    live: 'LIVE NOW',
    sessionsCta: 'Open live view →',
    dashboardCta: 'Open live view',
    code: (code: string) => `Code ${code}`,
    joinCode: (code: string) => `Join code ${code}`,
    started: (time: string) => `started ${time}`,
    openUntil: (time: string) => `open until ${time}`,
    paused: 'Paused',
    timeLeft: 'Time left',
    separator: ' · ',
  },

  empty: {
    live: {
      title: 'Nothing live right now',
      description: 'Publish an exam as a live session and it shows up here.',
    },
    upcoming: {
      title: 'No upcoming sessions',
      description: 'Schedule an exam and it shows up here.',
    },
    past: {
      title: 'No past sessions yet',
      description: 'Sessions show up here once they end.',
    },
  } satisfies Record<SessionTab, { title: string; description: string }>,
  loading: 'Loading your sessions…',
  loadFailed: 'We couldn’t load your sessions.',
} as const;
