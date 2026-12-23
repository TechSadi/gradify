import { ERROR_MESSAGES } from '@gradify/shared';

// Import copy (docs/design: StyleCImport). The upload states the mockup doesn't show were decided
// in step 4.1 (DESIGN-NOTES 2.2, row 12).

export const IMPORT = {
  section: 'Exams',
  eyebrow: (examTitle: string) => `Exams / ${examTitle}`,
  title: 'Import questions',
  stepsLabel: 'Import steps',
  steps: ['Upload', 'Processing', 'Review questions'],

  upload: {
    title: 'Drop your exam paper here',
    hint: "PDF or Word (.docx), up to 20 MB. Scanned papers are fine, we'll read them with OCR.",
    choose: 'Choose file',
    features: [
      'Multiple choice, true/false and fill-in-the-blank are detected',
      'Answer keys are picked up when the paper includes them',
      'Nothing is published until you review each question',
    ],
    // Step 4.1, not in the mockup.
    dragOver: 'Drop to upload',
    uploading: (fileName: string) => `Uploading ${fileName}…`,
    progressLabel: 'Upload progress',
    percent: (value: number) => `${value}%`,
    checking: 'Checking the file…',
    invalid: ERROR_MESSAGES.IMPORT_FILE_INVALID,
    failed: 'Upload failed. Check your connection and try again.',
    retry: 'Try again',
  },

  processing: {
    pages: (count: number) => (count === 1 ? '1 page' : `${count} pages`),
    scanned: 'scanned',
    percent: (value: number) => `${value}%`,
    rows: {
      uploaded: 'File uploaded',
      ocr: 'Reading scanned pages (OCR)',
      finding: 'Finding questions and answer options',
      matching: 'Matching the answer key',
    },
    footer: 'This usually takes under a minute. You can leave this page.',
    // Step 4.4, not in the mockup: names for screen readers.
    progressLabel: 'Import progress',
    rowsLabel: 'Import progress steps',
    rowState: { done: 'done', current: 'in progress', pending: 'not started' },
  },

  // Step 4.4, not in the mockup: the job page around the steps, and a failed import.
  loading: 'Loading the import…',
  loadFailed: 'Couldn’t load this import',
  failed: {
    retry: 'Retry',
    another: 'Upload another file',
    // Step 4.5: a failed import that kept the questions found before it stopped.
    partial: (count: number) =>
      `We found ${count} ${count === 1 ? 'question' : 'questions'} before this stopped.`,
    review: 'Review what was found',
  },

  review: {
    /** "We found 14 questions. 2 need your attention before you can add them." */
    found: (count: number, needsAttention: number) => {
      const found = `We found ${count} ${count === 1 ? 'question' : 'questions'}.`;
      if (needsAttention === 0) return found;
      return needsAttention === 1
        ? `${found} 1 needs your attention before you can add it.`
        : `${found} ${needsAttention} need your attention before you can add them.`;
    },

    // Step 4.5. The card and footer copy is the mockup's; the rest was decided in step 4.5.
    stoppedEarly: 'This import stopped early. These are the questions found before it stopped.',
    draftsLabel: 'Questions found',
    loading: 'Loading the questions…',
    loadFailed: 'Couldn’t load the questions',
    empty: {
      title: 'No questions to review',
      description: 'Upload another file, or add questions in the builder.',
    },

    viewer: {
      label: 'Original file',
      page: (page: number, total: number) => `Original · page ${page} of ${total}`,
      text: 'Original text',
      noText: 'Select a question to see the text it was read from.',
      previous: 'Previous page',
      next: 'Next page',
      alt: (page: number) => `Page ${page} of the original file`,
      loading: 'Loading the page…',
      skipped: 'Not read: monthly scan limit reached',
      failed: 'Couldn’t load this page',
      retry: 'Try again',
      box: (number: number) => `Question ${number}`,
    },

    card: {
      label: (number: number) => `Question ${number}`,
      heading: (number: number, type: string) => `${String(number).padStart(2, '0')} · ${type}`,
      flagsLabel: 'Things to check',
      flags: {
        ocr: 'Check OCR text',
        low_confidence: 'Low confidence',
        ambiguous_type: 'Check question type',
        duplicate: 'Possible duplicate',
        duplicate_options: 'Repeated options',
        too_long: 'Text too long',
      },
      edit: 'Edit',
      done: 'Done',
      remove: 'Remove',
      approve: 'Approve',
      approved: 'Approved',
      toggleEditor: (action: string, number: number) => `${action} question ${number}`,
      removeLabel: (number: number) => `Remove question ${number}`,
      approveLabel: (number: number) => `Approve question ${number}`,
      saving: 'Saving…',
      saveFailed: (message: string) => `Not saved. ${message}`,
      retrySave: 'Try again',
    },

    remove: {
      title: 'Remove this question?',
      description: (number: number) =>
        `Question ${number} won’t be added to your exam. You can’t undo this.`,
      confirm: 'Remove question',
      done: (number: number) => `Question ${number} removed.`,
    },

    footer: {
      /** "12 of 14" is bold: [bold, rest]. */
      approved: (approved: number, total: number) =>
        [
          `${approved} of ${total}`,
          total === 1 ? ' question approved' : ' questions approved',
        ] as const,
      approveAll: 'Approve all remaining',
      add: (count: number) =>
        count === 1 ? 'Add 1 question to exam' : `Add ${count} questions to exam`,
      approvedAll: (approved: number, needsFixing: number) => {
        const done = `Approved ${approved} ${approved === 1 ? 'question' : 'questions'}.`;
        if (needsFixing === 0) return done;
        return `${done} ${needsFixing} ${needsFixing === 1 ? 'needs' : 'need'} fixing first.`;
      },
    },
  },

  done: {
    title: 'These questions were added to your exam.',
    open: 'Open the builder',
  },
} as const;
