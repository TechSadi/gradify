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
  },
} as const;
