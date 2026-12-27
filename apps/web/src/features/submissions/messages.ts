import {
  ERROR_MESSAGES,
  MAX_INTEGRITY_EVENTS_PER_ATTEMPT,
  SUBMIT_REASON_LABELS,
  type SubmitReason,
  type TimelineEventType,
} from '@gradify/shared';
import { LIVE } from '@/features/live/messages';
import { RESULTS } from '@/features/results/messages';
import { formatCount } from '@/lib/format';

// Student submissions. Copy from the mockup: docs/design/Gradify interactive ui design.html,
// tpl-Submission / tpl-SubmissionMobile, and DESIGN-NOTES 2.2 row 17 and 4.8. Not in the mockup
// (step 5.3): the "Analytics" link of the breadcrumb, the screen-reader-only "Details" and
// "Actions" headers, the endings "Window closed" and "Too many monitoring events", the
// no-match line, the not-found pop-up and the dashes for what a student doesn't have yet.
// Nor (step 6.2): "No full screen", the note under the list, and the timeline's events that aren't flags, its "off" and "incomplete" lines.

export const SUBMISSIONS = {
  page: 'Student submissions',
  breadcrumb: 'Breadcrumb',
  analytics: 'Analytics',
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
  /** Grey: the browser has no full screen, which is not a flag. */
  noFullscreen: LIVE.flags.fullscreen_unsupported,
  flagNote: LIVE.flagNote,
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
    monitoringOff: 'Monitoring was off for this exam.',
    /** Past the limit events are counted but not kept. */
    incomplete: `This list is incomplete: only the first ${MAX_INTEGRITY_EVENTS_PER_ATTEMPT.toLocaleString('en')} monitoring events are kept.`,
    /** Names the Flag icon of a flag in the timeline, for screen readers. */
    flag: 'Flag',
    /** "Tried to paste · 4 times" */
    repeated: (label: string, count: number) => `${label} · ${formatCount(count, 'time')}`,
    notFound: {
      title: ERROR_MESSAGES.NOT_FOUND,
      body: 'This student isn’t in this session.',
    },
    loadFailed: 'We couldn’t load this student',
  },
  /** How the attempt ended (DESIGN-NOTES 4.8). Shared with the Excel export. */
  endings: SUBMIT_REASON_LABELS satisfies Record<SubmitReason, string>,
  /** The timeline's events: the live roster's labels, but the mockup's for leaving the exam. */
  events: {
    ...LIVE.flags,
    tab_hidden: 'Left the exam tab',
    window_blur: 'Left the exam window',
  } satisfies Record<TimelineEventType, string>,
} as const;
