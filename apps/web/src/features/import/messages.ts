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
} as const;
