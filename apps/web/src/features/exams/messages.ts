import type { ExamDisplayStatus } from '@gradify/shared';

// Exams copy (docs/design: StyleCExams, StyleCNewExam). What the mockups don't show was decided
// in step 2.3 (DESIGN-NOTES 2.2, rows 8 to 10).

export type ExamTab = 'all' | ExamDisplayStatus;

/** My exams and the dashboard share them. */
export const EXAM_TABS: readonly { id: ExamTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'draft', label: 'Drafts' },
  { id: 'scheduled', label: 'Scheduled' },
  { id: 'live', label: 'Live' },
  { id: 'closed', label: 'Closed' },
];

export const EXAMS = {
  section: 'Exams',
  title: 'My exams',
  importExam: 'Import PDF / Word',
  newExam: 'New exam',
  filterLabel: 'Filter exams',
  search: 'Search exams or courses',
  sort: 'Sort: Last edited',
  minutes: (timeLimitSec: number) => `${Math.round(timeLimitSec / 60)} min`,

  mode: { live: 'Live classroom', scheduled: 'Scheduled', none: 'Not set' },
  notPublished: 'Not published',
  notStarted: 'Not started yet',
  joined: (count: number) => `${count} joined`,
  opens: (day: string) => `Opens ${day}`,
  edited: (when: string) => `Edited ${when}`,
  action: {
    edit: 'Continue editing',
    schedule: 'Publish again',
    live: 'Open live view',
    results: 'View results',
  },

  menu: {
    label: (title: string) => `More actions for ${title}`,
    duplicate: 'Duplicate',
    delete: 'Delete',
  },
  duplicated: (title: string) => `“${title}” created.`,
  delete: {
    title: 'Delete this exam?',
    description: (title: string) =>
      `“${title}” and its questions, sessions and results will be deleted. You can’t undo this.`,
    confirm: 'Delete exam',
    done: 'Exam deleted.',
  },

  empty: {
    none: {
      title: 'No exams yet',
      description: 'Create your first exam, or import one from a PDF or Word file.',
    },
    tab: { title: 'No exams here', description: 'No exam has this status right now.' },
    search: {
      title: 'No exams match your search',
      description: 'Try another title or course, or look in another tab.',
    },
  },
  loading: 'Loading your exams…',
  loadFailed: 'We couldn’t load your exams',
} as const;

export const NEW_EXAM = {
  eyebrow: 'Exams / New exam',
  title: 'Create a new exam',
  start: {
    title: '1. How do you want to start?',
    hint: 'You can always add, edit or import more questions later.',
    blank: {
      title: 'Start from scratch',
      description: 'Write multiple choice, true/false and fill-in-the-blank questions yourself.',
    },
    import: {
      title: 'Import PDF or Word',
      description:
        'Upload an existing paper, even a scanned one. You review every question before it goes in.',
    },
    duplicate: {
      title: 'Duplicate an exam',
      description:
        'Reuse one of your past exams as a starting point, with its questions and settings.',
      none: 'You have no exams to duplicate yet.',
    },
  },
  source: {
    label: 'Exam to duplicate',
    placeholder: 'Choose an exam',
    required: 'Choose an exam to duplicate.',
  },
  details: {
    title: '2. Exam details',
    examTitle: 'Exam title',
    course: 'Course or class',
    timeLimit: 'Time limit',
    minutes: 'minutes',
    instructions: 'Instructions for students',
    optional: '(optional)',
  },
  cancel: 'Cancel',
  create: 'Create exam',
  /** With Import picked (mockup: nextLabel). */
  continueToUpload: 'Continue to upload',
} as const;
