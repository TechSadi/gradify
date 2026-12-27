import { ATTEMPT_STATUS_LABELS, ERROR_MESSAGES } from '@gradify/shared';
import { formatCount } from '@/lib/format';

// Results and analytics. Copy from the mockup: docs/design/Gradify interactive ui design.html,
// tpl-Results / tpl-ResultsMobile, and DESIGN-NOTES 2.2 row 16. "No submissions yet" and the
// Live badge while the session runs are not in the mockups (step 5.1). Step 5.2 added the
// Discrimination and Avg time columns, the Rank column, the endings the mockup doesn't show, the
// "N events" monitoring pill and the Across sessions table (DESIGN-NOTES 2.2 row 16).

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
  questions: {
    label: 'Questions',
    columns: {
      question: 'Question',
      type: 'Type',
      correct: 'Correct',
      discrimination: 'Discrimination',
      averageTime: 'Avg time',
      commonWrong: 'Most common wrong answer',
    },
    /** Under the table while some discrimination is still a dash. */
    discriminationLater: 'Discrimination shows once 10 students have submitted.',
  },
  students: {
    label: 'Students',
    loadFailed: 'We couldn’t load the students',
    columns: {
      rank: 'Rank',
      student: 'Student',
      score: 'Score',
      time: 'Time',
      submitted: 'Submitted',
      proctoring: 'Proctoring',
    },
    /** How a submitted attempt ended. */
    reasons: {
      student: 'By student',
      time_up: 'Auto at time limit',
      teacher_ended: 'Ended by teacher',
      window_closed: 'Window closed',
      violations: 'Auto at event limit',
    },
    /** In place of how it ended, for a student who hasn't submitted. */
    statuses: {
      in_progress: ATTEMPT_STATUS_LABELS.in_progress,
      not_started: ATTEMPT_STATUS_LABELS.not_started,
      voided: ATTEMPT_STATUS_LABELS.voided,
    },
    noFlags: 'No flags',
    /** "1 flag", "3 flags" (step 6.2; the mockup says "events", but only flags are counted) */
    flags: (count: number) => formatCount(count, 'flag'),
    empty: {
      title: 'No students yet',
      body: 'Students appear here as they join.',
    },
  },
  trends: {
    title: 'Across sessions',
    sub: 'Average and median score of each session of this exam',
    /** Names the scrolling table apart from its section. */
    tableLabel: 'Sessions of this exam',
    columns: {
      session: 'Session',
      version: 'Version',
      submitted: 'Submitted',
      average: 'Average',
      median: 'Median',
    },
    current: 'This session',
  },
} as const;
