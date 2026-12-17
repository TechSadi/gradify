// Dashboard copy (docs/design: StyleCDashboard). Shared exam copy is in features/exams.

export const DASHBOARD = {
  statsLabel: 'Overview',
  stats: {
    published: 'Published exams',
    activeNow: 'Students active now',
    attempts: 'Attempts this month',
    averageScore: 'Average score',
  },
  none: '—',
  statsLoading: 'Loading your numbers…',
  statsFailed: 'We couldn’t load your numbers.',
  tryAgain: 'Try again',
  examsTitle: 'Exams',
  tableLabel: 'Exams table',
  columns: {
    exam: 'Exam',
    mode: 'Mode',
    status: 'Status',
    questions: 'Questions',
    attempts: 'Attempts',
    date: 'Date',
  },
} as const;
