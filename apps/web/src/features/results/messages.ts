import { ERROR_MESSAGES } from '@gradify/shared';

// Results and analytics. Copy from the mockup: docs/design/Gradify interactive ui design.html,
// tpl-Results / tpl-ResultsMobile, and DESIGN-NOTES 2.2 row 16. "No submissions yet" and the
// Live badge while the session runs are not in the mockups (step 5.1).

export const RESULTS = {
  page: 'Results and analytics',
  loading: 'Loading the results…',
  loadFailed: 'We couldn’t load the results',
  notFound: {
    title: ERROR_MESSAGES.NOT_FOUND,
    body: 'This session doesn’t exist, or it belongs to another teacher.',
  },
  modes: { live: 'Live classroom', scheduled: 'Scheduled' },
  /** "closed 2 Dec, 15:20" */
  closed: (when: string) => `closed ${when}`,
  /** "version 3" */
  version: (versionNo: number) => `version ${versionNo}`,
  tabsLabel: 'Results sections',
  tabs: { overview: 'Overview', questions: 'Questions', students: 'Students' },
  stats: {
    submitted: 'Submitted',
    average: 'Average',
    median: 'Median',
    highest: 'Highest',
    averageTime: 'Average time',
  },
  /** Shown in place of a value nobody has yet. */
  none: '—',
  empty: {
    title: 'No submissions yet',
    body: 'The results appear here as students submit.',
  },
  distribution: {
    title: 'Score distribution',
    hint: 'Hover a bar for details',
    /** "9 students scored 60–69%" */
    hover: (count: number, range: string) => `${count} students scored ${range}%`,
    /** "9 students scored 60–69 percent" */
    bar: (count: number, range: string) => `${count} students scored ${range} percent`,
    caption: 'Score (%) · number of students',
    tableScore: 'Score (%)',
    tableCount: 'Number of students',
  },
  hardest: {
    title: 'Hardest questions',
    sub: 'Share of students who answered correctly',
  },
} as const;
