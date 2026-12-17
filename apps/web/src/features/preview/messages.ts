// Preview as student. Not in the mockups: decided in step 2.5 (DESIGN-NOTES 2.2).

export const PREVIEW = {
  page: 'Preview as student',
  ribbon: 'Preview',
  note: 'This is what students see. Nothing is saved.',
  back: 'Back to questions',
  loading: 'Loading the preview…',
  loadFailed: 'We couldn’t load this exam',
  submit: 'This is a preview, so there is nothing to submit.',
  empty: {
    title: 'No questions yet',
    description: 'Add a question to see your exam as students will.',
  },
} as const;
