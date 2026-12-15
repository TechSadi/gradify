// Dashboard copy (docs/design: StyleCDashboard). The empty state was decided in step 1.7.

export const DASHBOARD = {
  importExam: 'Import PDF / Word',
  newExam: 'New exam',
  statsLabel: 'Overview',
  stats: {
    published: 'Published exams',
    activeNow: 'Students active now',
    attempts: 'Attempts this month',
    averageScore: 'Average score',
  },
  examsTitle: 'Exams',
  filterLabel: 'Filter exams',
  tabs: [
    { id: 'all', label: 'All' },
    { id: 'draft', label: 'Drafts' },
    { id: 'scheduled', label: 'Scheduled' },
    { id: 'live', label: 'Live' },
    { id: 'closed', label: 'Closed' },
  ],
  empty: {
    title: 'No exams yet',
    description: 'Create your first exam, or import one from a PDF or Word file.',
  },
} as const;
