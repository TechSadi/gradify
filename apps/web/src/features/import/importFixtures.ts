import { DEFAULT_MATCH_RULES, type ImportDraftView, type ImportJobView } from '@gradify/shared';
import { EXAM } from '@/test/fixtures';

// For the tests: import jobs and drafts as the API returns them.

export const JOB_ID = '0193b3c4-6a7b-7c8d-9e0f-1a2b3c4d5e6f';
export const JOB_PATH = `/api/imports/${JOB_ID}`;
export const DRAFTS_PATH = `${JOB_PATH}/drafts`;

/** A4 in PDF points. */
export const A4: [number, number] = [595, 842];

export const job = (overrides: Partial<ImportJobView> = {}): ImportJobView => ({
  id: JOB_ID,
  examId: EXAM.id,
  fileName: 'chem210_quiz1_scan.pdf',
  // 2.8 MB
  fileSize: 2_936_013,
  status: 'processing',
  stage: 'finding_questions',
  progress: 68,
  errorCode: null,
  createdAt: '2026-12-22T09:00:00.000Z',
  pageCount: 4,
  scanned: true,
  draftCount: 0,
  needsAttention: 0,
  canRetry: false,
  kind: 'pdf',
  pageSizes: null,
  skippedPages: [],
  approvedCount: 0,
  canReview: false,
  ...overrides,
});

/** A job ready for review: 2 pages, 3 drafts, one flagged. */
export const reviewJob = (overrides: Partial<ImportJobView> = {}): ImportJobView =>
  job({
    status: 'review',
    stage: null,
    progress: 100,
    pageCount: 2,
    pageSizes: [A4, A4],
    draftCount: 3,
    needsAttention: 1,
    canReview: true,
    ...overrides,
  });

export const draftId = (number: number) => `0193b3c4-6a7b-7c8d-9e0f-00000000d00${number}`;

const common: Pick<
  ImportDraftView,
  'confidence' | 'flags' | 'status' | 'questionId' | 'points' | 'explanation' | 'matchRules'
> = {
  confidence: 0.96,
  flags: [],
  status: 'pending',
  questionId: null,
  points: 1,
  explanation: null,
  matchRules: { ...DEFAULT_MATCH_RULES },
};

/** "Which of these is an alkane?", ready to approve. */
export const MCQ_DRAFT: ImportDraftView = {
  ...common,
  id: draftId(1),
  position: 1,
  page: 1,
  bbox: [59.5, 84.2, 535.5, 252.6],
  rawText: '1. Which of these is an alkane?\nA. Ethene\nB. Propane\nC. Ethyne\nD. Benzene',
  type: 'mcq',
  stem: 'Which of these is an alkane?',
  options: [
    { id: 'o1', text: 'Ethene' },
    { id: 'o2', text: 'Propane' },
    { id: 'o3', text: 'Ethyne' },
    { id: 'o4', text: 'Benzene' },
  ],
  correct: { optionId: 'o2' },
};

/** Read with OCR and no answer key: two flags, and no correct answer yet. */
export const FLAGGED_DRAFT: ImportDraftView = {
  ...common,
  id: draftId(2),
  position: 2,
  page: 1,
  bbox: [59.5, 421, 535.5, 589.4],
  rawText: '2. Methane is a gas at room temperature.',
  type: 'true_false',
  stem: 'Methane is a gas at room temperature.',
  options: [true, false],
  correct: null,
  confidence: 0.62,
  flags: ['ocr', 'no_answer'],
};

export const BLANK_DRAFT: ImportDraftView = {
  ...common,
  id: draftId(3),
  position: 1,
  page: 2,
  bbox: [59.5, 84.2, 535.5, 168.4],
  rawText: '3. The formula of water is _____.',
  type: 'fill_blank',
  stem: 'The formula of water is _____.',
  options: [],
  correct: { accepted: ['H2O'] },
  confidence: 0.91,
};

export const DRAFTS = [MCQ_DRAFT, FLAGGED_DRAFT, BLANK_DRAFT];
