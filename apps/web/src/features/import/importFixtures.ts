import type { ImportJobView } from '@gradify/shared';
import { EXAM } from '@/test/fixtures';

// For the tests: import jobs as GET /api/imports/:id returns them.

export const JOB_ID = '0193b3c4-6a7b-7c8d-9e0f-1a2b3c4d5e6f';
export const JOB_PATH = `/api/imports/${JOB_ID}`;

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
  ...overrides,
});
