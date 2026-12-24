import { ERROR_MESSAGES, type ParticipantFlagType, type SubmitReason } from '@gradify/shared';
import { RESULTS } from '@/features/results/messages';
import { formatCount } from '@/lib/format';

// Student submissions. Copy from the mockup: docs/design/Gradify interactive ui design.html,
// tpl-Submission / tpl-SubmissionMobile, and DESIGN-NOTES 2.2 row 17 and 4.8. Not in the mockup
// (step 5.3): the "Analytics" link of the breadcrumb, the screen-reader-only "Details" and
// "Actions" headers, the endings "Window closed" and "Too many monitoring events", the
// no-match line, the not-found pop-up and the dashes for what a student doesn't have yet.

export const SUBMISSIONS = {
  page: 'Student submissions',
  breadcrumb: 'Breadcrumb',
  analytics: 'Analytics',
  exportPdf: 'Export PDF',
  exportExcel: 'Export Excel',
  filters: {
    label: 'Filter students',
    /** "All students (38)" */
    all: (count: number) => `All students (${count.toLocaleString('en')})`,
    /** "Flagged (3)" */
    flagged: (count: number) => `Flagged (${count.toLocaleString('en')})`,
    clean: 'No flags',
  },
  search: 'Search students',
  list: 'Students',
  columns: {
    student: 'Student',
    score: 'Score',
    monitoring: 'Monitoring',
    /** Screen readers only: the column of "View details ›". */
    details: 'Details',
    /** Screen readers only: the row menu's column, while the session runs (DESIGN-NOTES 4.7). */
    actions: 'Actions',
  },
  /** "2 flags", after a Flag icon (DESIGN-NOTES 7: the mockup's "⚑"). */
  flags: (count: number) => formatCount(count, 'flag'),
  noFlags: 'None',
  viewDetails: 'View details',
  /** "Showing 10 of 38 students · click a student to see details" */
  footer: (shown: number, total: number) =>
    `Showing ${shown.toLocaleString('en')} of ${formatCount(total, 'student')} · click a student to see details`,
  noMatch: 'No students match these filters.',
  empty: RESULTS.students.empty,
  loadFailed: RESULTS.students.loadFailed,
  loading: 'Loading the students…',
  notFound: RESULTS.notFound,
  /** Shown in place of a value the student doesn't have yet. */
  none: '—',
  details: {
    title: 'Student details',
    loading: 'Loading the student…',
    /** "Guest · joined with code 482 913" */
    joined: (code: string) => `Guest · joined with code ${code}`,
    marks: 'Marks',
    /** "13 / 15" */
    score: (score: number, maxScore: number) => `${score} / ${maxScore}`,
    /** " · 87%" */
    percent: (percent: number) => ` · ${percent}%`,
    started: 'Started',
    submitted: 'Submitted',
    timeTaken: 'Time taken',
    howItEnded: 'How it ended',
    rank: 'Rank',
    /** "4 of 38" */
    rankOf: (rank: number, of: number) => `${rank} of ${of.toLocaleString('en')}`,
    /** "Monitoring flags (2)" */
    flagsTitle: (count: number) => `Monitoring flags (${count})`,
    flagNote: 'Flags are signals, not proof. Review them before taking action.',
    clean: 'No monitoring events. Stayed in the exam the whole time.',
    notFound: {
      title: ERROR_MESSAGES.NOT_FOUND,
      body: 'This student isn’t in this session.',
    },
    loadFailed: 'We couldn’t load this student',
  },
  /** How the attempt ended (DESIGN-NOTES 4.8). */
  endings: {
    student: 'Submitted',
    time_up: 'Time ran out (auto-submitted)',
    teacher_ended: 'Ended by teacher',
    window_closed: 'Window closed (auto-submitted)',
    violations: 'Too many monitoring events (auto-submitted)',
  } satisfies Record<SubmitReason, string>,
  /** The flags violationCount counts. */
  flagTypes: {
    tab_hidden: 'Left the exam tab',
    fullscreen_exit: 'Exited full screen',
    window_blur: 'Left the exam window',
  } satisfies Record<ParticipantFlagType, string>,
} as const;
