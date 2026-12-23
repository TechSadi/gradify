import { randomUUID } from 'node:crypto';
import { expect, type Page, type Request } from '@playwright/test';
import { choose } from './exams';

// The import specs (steps 4.4 and 4.5). The e2e stack has no Backblaze B2 and no import worker,
// so the import API is answered by page.route; the exam and the builder are real. The types
// mirror packages/shared (the e2e package doesn't depend on it).

/** Copy from ERROR_MESSAGES in packages/shared. */
export const IMPORT_FAILED = 'We couldn’t read this file. Try exporting it again as PDF.';

type Status = 'uploaded' | 'queued' | 'processing' | 'review' | 'done' | 'failed';
type Flag =
  | 'ocr'
  | 'low_confidence'
  | 'no_answer'
  | 'ambiguous_type'
  | 'duplicate'
  | 'duplicate_options'
  | 'too_long';

/** Every field of ImportJobView (its schema is strict). */
export interface JobView {
  id: string;
  examId: string;
  fileName: string;
  fileSize: number;
  status: Status;
  stage: 'reading' | 'ocr' | 'finding_questions' | 'matching_key' | null;
  progress: number;
  errorCode: 'IMPORT_FILE_INVALID' | 'IMPORT_FAILED' | null;
  createdAt: string;
  pageCount: number | null;
  scanned: boolean;
  draftCount: number;
  needsAttention: number;
  canRetry: boolean;
  kind: 'pdf' | 'docx';
  pageSizes: [number, number][] | null;
  skippedPages: number[];
  approvedCount: number;
  canReview: boolean;
}

export const jobView = (examId: string, changes: Partial<JobView> = {}): JobView => ({
  id: randomUUID(),
  examId,
  fileName: 'Biology midterm 2026.pdf',
  // 2.8 MB, 1024-based.
  fileSize: Math.round(2.8 * 1024 * 1024),
  status: 'queued',
  stage: null,
  progress: 0,
  errorCode: null,
  createdAt: new Date().toISOString(),
  pageCount: null,
  scanned: false,
  draftCount: 0,
  needsAttention: 0,
  canRetry: false,
  kind: 'pdf',
  pageSizes: null,
  skippedPages: [],
  approvedCount: 0,
  canReview: false,
  ...changes,
});

/** A4 in PDF points. */
export const A4: [number, number] = [595, 842];

/** A job ready for review: 2 pages of A4, the drafts below, 2 of them flagged. */
export const reviewJobView = (examId: string, changes: Partial<JobView> = {}) =>
  jobView(examId, {
    status: 'review',
    progress: 100,
    pageCount: 2,
    scanned: true,
    pageSizes: [A4, A4],
    draftCount: 3,
    needsAttention: 2,
    canReview: true,
    ...changes,
  });

/** A new exam through /exams/new with Import picked; returns its id. */
export async function createImportExam(page: Page, title = 'Biology midterm') {
  await page.goto('/exams/new');
  await choose(page, 'Import PDF or Word');
  await page.getByLabel('Exam title').fill(title);
  await page.getByLabel('Time limit').fill('30');
  await page.getByRole('button', { name: 'Continue to upload' }).click();
  await expect(page).toHaveURL(/\/exams\/[0-9a-f-]{36}\/import$/);
  return page.url().split('/').at(-2) as string;
}

export const openJob = (page: Page, job: JobView) =>
  page.goto(`/exams/${job.examId}/import/${job.id}`);

/**
 * Answers GET /api/imports/:id with `state.job`, which a test can change (the page fetches the
 * job again whenever its socket connects). Returns the state and the retry requests seen.
 */
export async function fakeJob(page: Page, job: JobView) {
  const state = { job, retries: 0 };
  await page.route(`**/api/imports/${job.id}`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({ status: 200, json: state.job });
  });
  return state;
}

// Review (step 4.5).

const MATCH_RULES = { caseSensitive: false, ignoreAccents: true, ignorePunctuation: false };

/** Every field of ImportDraftView. */
export interface DraftView {
  id: string;
  position: number;
  page: number;
  bbox: [number, number, number, number] | null;
  rawText: string;
  confidence: number;
  flags: Flag[];
  status: 'pending' | 'approved';
  questionId: string | null;
  type: 'mcq' | 'true_false' | 'fill_blank';
  stem: string;
  options: unknown[];
  correct: unknown;
  points: number;
  explanation: string | null;
  matchRules: typeof MATCH_RULES;
}

type DraftFields = Omit<
  DraftView,
  'id' | 'status' | 'questionId' | 'points' | 'explanation' | 'matchRules'
>;

const draft = (fields: DraftFields): DraftView => ({
  id: randomUUID(),
  status: 'pending',
  questionId: null,
  points: 1,
  explanation: null,
  matchRules: { ...MATCH_RULES },
  ...fields,
});

/**
 * Three drafts on two pages: a multiple choice question with no answer key, a true/false read
 * with OCR, and a fill in the blank that looks good. New ids every call.
 */
export const reviewDrafts = (): [DraftView, DraftView, DraftView] => [
  draft({
    position: 1,
    page: 1,
    bbox: [59.5, 84.2, 535.5, 252.6],
    rawText: '1. Which of these is an alkane?\nA. Ethene\nB. Propane\nC. Ethyne\nD. Benzene',
    confidence: 0.71,
    flags: ['no_answer'],
    type: 'mcq',
    stem: 'Which of these is an alkane?',
    options: [
      { id: 'o1', text: 'Ethene' },
      { id: 'o2', text: 'Propane' },
      { id: 'o3', text: 'Ethyne' },
      { id: 'o4', text: 'Benzene' },
    ],
    correct: null,
  }),
  draft({
    position: 2,
    page: 1,
    bbox: [59.5, 421, 535.5, 589.4],
    rawText: '2. Methane is a gas at room temperature.\nTrue / False',
    confidence: 0.58,
    flags: ['ocr', 'low_confidence'],
    type: 'true_false',
    stem: 'Methane is a gas at room temperature.',
    options: [true, false],
    correct: { value: true },
  }),
  draft({
    position: 1,
    page: 2,
    bbox: [59.5, 84.2, 535.5, 168.4],
    rawText: '3. The formula of water is _____.',
    confidence: 0.94,
    flags: [],
    type: 'fill_blank',
    stem: 'The formula of water is _____.',
    options: [],
    correct: { accepted: ['H2O'] },
  }),
];

/** Where the fake signed page URLs point: allowed by the CSP's img-src, answered by page.route. */
export const PAGE_HOST = 'https://f003.backblazeb2.com';

/** A 1×1 PNG: the page picture. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);

export interface SentRequest {
  method: string;
  /** After /api/imports/:id, e.g. `/drafts/<id>/approve`. */
  path: string;
  body: unknown;
}

const draftBody = (request: Request) => {
  const text = request.postData();
  return text ? (JSON.parse(text) as unknown) : undefined;
};

/**
 * The review API as the server answers it, over `drafts` kept in memory: the job, the drafts,
 * the page URLs (and their pictures), edits, approve (an IMPORT_DRAFT_INVALID 422 for the draft
 * ids put in `state.invalid`), remove, approve all and add to exam. Every call is kept in
 * `state.sent`.
 */
export async function fakeReview(page: Page, job: JobView, drafts: DraftView[]) {
  const state = {
    job,
    drafts: [...drafts],
    sent: [] as SentRequest[],
    invalid: new Map<string, string[]>(),
  };
  await page.route(`**/api/imports/${job.id}`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({ status: 200, json: state.job });
  });
  await page.route(`${PAGE_HOST}/**`, (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: PNG }),
  );
  await page.route(`**/api/imports/${job.id}/**`, async (route) => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname.slice(`/api/imports/${job.id}`.length);
    state.sent.push({ method, path, body: draftBody(request) });
    const draftOf = (id: string | undefined) => state.drafts.find((d) => d.id === id);
    const replace = (next: DraftView) => {
      state.drafts = state.drafts.map((d) => (d.id === next.id ? next : d));
      return route.fulfill({ status: 200, json: next });
    };

    const pageMatch = /^\/pages\/(\d+)$/.exec(path);
    if (method === 'GET' && pageMatch) {
      return route.fulfill({
        status: 200,
        json: {
          url: `${PAGE_HOST}/file/gradify-uploads/imports/${job.id}/pages/${pageMatch[1]}.png?Signature=e2e`,
          expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        },
      });
    }
    if (method === 'GET' && path === '/drafts') {
      return route.fulfill({ status: 200, json: { drafts: state.drafts } });
    }
    if (method === 'POST' && path === '/drafts/approve-all') {
      let approved = 0;
      let needsFixing = 0;
      state.drafts = state.drafts.map((d) => {
        if (d.status === 'approved') return d;
        if (d.correct === null) {
          needsFixing += 1;
          return d;
        }
        approved += 1;
        return { ...d, status: 'approved' };
      });
      return route.fulfill({ status: 200, json: { approved, needsFixing, drafts: state.drafts } });
    }
    if (method === 'POST' && path === '/add-to-exam') {
      const added = state.drafts.filter((d) => d.status === 'approved').length;
      state.job = { ...state.job, status: 'done', canReview: false, approvedCount: added };
      return route.fulfill({ status: 200, json: { added, examId: job.examId } });
    }
    const draftMatch = /^\/drafts\/([0-9a-f-]{36})(\/approve)?$/.exec(path);
    const target = draftOf(draftMatch?.[1]);
    if (draftMatch && target) {
      if (method === 'PATCH') {
        return replace({ ...target, ...(draftBody(request) as object), status: 'pending' });
      }
      if (method === 'DELETE') {
        state.drafts = state.drafts.filter((d) => d.id !== target.id);
        return route.fulfill({ status: 204 });
      }
      if (method === 'POST' && draftMatch[2]) {
        const issues = state.invalid.get(target.id);
        if (issues) {
          return route.fulfill({
            status: 422,
            json: {
              error: {
                code: 'IMPORT_DRAFT_INVALID',
                message: 'Fix this question before approving it.',
                details: { issues },
              },
            },
          });
        }
        return replace({ ...target, status: 'approved' });
      }
    }
    return route.fallback();
  });
  return state;
}
