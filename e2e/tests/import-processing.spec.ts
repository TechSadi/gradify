import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { createTeacher, signIn } from './accounts';
import { choose } from './exams';
import { expectNoSidewaysScroll, isPhoneProject } from './helpers';
import { test } from './test';

// Step 4.4: Import PDF or Word, the Processing step and what follows it. The e2e stack has no
// Backblaze B2 and no import worker, so GET /api/imports/:id (and the retry) are answered by
// page.route with each state of the job; live socket progress is checked by hand. Creating the
// exam is real. Both projects; the sideways-scroll checks run at 390 px.

// Copy from ERROR_MESSAGES in packages/shared (the e2e package doesn't depend on it).
const IMPORT_FAILED = 'We couldn’t read this file. Try exporting it again as PDF.';
const FOOTER = 'This usually takes under a minute. You can leave this page.';
const ROWS = [
  'File uploaded',
  'Reading scanned pages (OCR)',
  'Finding questions and answer options',
  'Matching the answer key',
];

type Status = 'uploaded' | 'queued' | 'processing' | 'review' | 'done' | 'failed';

/** Every field of ImportJobView (its schema is strict). */
interface JobView {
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
}

const jobView = (examId: string, changes: Partial<JobView> = {}): JobView => ({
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
  ...changes,
});

/** A new exam through /exams/new with Import picked; returns its id. */
async function createImportExam(page: Page, title = 'Biology midterm') {
  await page.goto('/exams/new');
  await choose(page, 'Import PDF or Word');
  await page.getByLabel('Exam title').fill(title);
  await page.getByLabel('Time limit').fill('30');
  await page.getByRole('button', { name: 'Continue to upload' }).click();
  await expect(page).toHaveURL(/\/exams\/[0-9a-f-]{36}\/import$/);
  return page.url().split('/').at(-2) as string;
}

/**
 * Answers GET /api/imports/:id with `state.job`, which a test can change (the page fetches the
 * job again whenever its socket connects). Returns the state and the retry requests seen.
 */
async function fakeJob(page: Page, job: JobView) {
  const state = { job, retries: 0 };
  await page.route(`**/api/imports/${job.id}`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({ status: 200, json: state.job });
  });
  return state;
}

const openJob = (page: Page, job: JobView) => page.goto(`/exams/${job.examId}/import/${job.id}`);

test('a running import shows the Processing step with its progress', async ({
  page,
  request,
}, testInfo) => {
  await signIn(page, await createTeacher(request, 'Awa Njie'));
  const examId = await createImportExam(page);
  const job = jobView(examId, {
    status: 'processing',
    stage: 'finding_questions',
    progress: 68,
    pageCount: 4,
    scanned: true,
  });
  await fakeJob(page, job);
  await openJob(page, job);

  await expect(page.getByRole('heading', { level: 1, name: 'Import questions' })).toBeVisible();
  await expect(page.getByText('Exams / Biology midterm')).toBeVisible();
  const stepper = page.getByRole('list', { name: 'Import steps' });
  await expect(stepper).toContainText('✓Upload2Processing3Review questions');
  await expect(stepper.locator('[aria-current="step"]')).toHaveText('2Processing');

  const step = page.getByRole('region', { name: 'Processing' });
  await expect(step.getByText(job.fileName)).toBeVisible();
  await expect(step.getByText('4 pages · 2.8 MB · scanned')).toBeVisible();
  await expect(step.getByText('68%', { exact: true })).toBeVisible();
  const bar = step.getByRole('progressbar', { name: 'Import progress' });
  await expect(bar).toHaveAttribute('aria-valuenow', '68');
  await expect(bar).toHaveAttribute('aria-valuemin', '0');
  await expect(bar).toHaveAttribute('aria-valuemax', '100');

  const rows = step.getByRole('list', { name: 'Import progress steps' }).getByRole('listitem');
  await expect(rows).toHaveCount(4);
  for (const [index, label] of ROWS.entries()) await expect(rows.nth(index)).toContainText(label);
  await expect(rows.nth(0)).toHaveAttribute('data-state', 'done');
  await expect(rows.nth(1)).toHaveAttribute('data-state', 'done');
  await expect(rows.nth(2)).toHaveAttribute('aria-current', 'step');
  await expect(rows.nth(3)).toHaveAttribute('data-state', 'pending');
  await expect(step.getByText(FOOTER)).toBeVisible();

  if (isPhoneProject(testInfo)) await expectNoSidewaysScroll(page);
});

test('a finished import shows the Review banner', async ({ page, request }, testInfo) => {
  await signIn(page, await createTeacher(request, 'Binta Sanneh'));
  const examId = await createImportExam(page);
  const job = jobView(examId, {
    status: 'review',
    stage: 'matching_key',
    progress: 100,
    pageCount: 4,
    scanned: true,
    draftCount: 14,
    needsAttention: 2,
  });
  await fakeJob(page, job);
  await openJob(page, job);

  const stepper = page.getByRole('list', { name: 'Import steps' });
  await expect(stepper).toContainText('✓Upload✓Processing3Review questions');
  await expect(stepper.locator('[aria-current="step"]')).toHaveText('3Review questions');

  const review = page.getByRole('region', { name: 'Review questions' });
  await expect(
    review.getByText('We found 14 questions. 2 need your attention before you can add them.'),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: 'Processing' })).toHaveCount(0);

  if (isPhoneProject(testInfo)) await expectNoSidewaysScroll(page);
});

test('a failed import can be retried once and goes back to processing', async ({
  page,
  request,
}, testInfo) => {
  await signIn(page, await createTeacher(request, 'Ebrima Darboe'));
  const examId = await createImportExam(page);
  const job = jobView(examId, {
    status: 'failed',
    stage: 'reading',
    progress: 5,
    errorCode: 'IMPORT_FAILED',
    canRetry: true,
  });
  const state = await fakeJob(page, job);
  await page.route(`**/api/imports/${job.id}/retry`, async (route) => {
    state.retries += 1;
    state.job = { ...job, status: 'queued', stage: null, progress: 0, errorCode: null };
    await route.fulfill({ status: 200, json: state.job });
  });
  await openJob(page, job);

  const step = page.getByRole('region', { name: 'Processing' });
  await expect(step.getByRole('alert')).toHaveText(IMPORT_FAILED);
  await expect(step.getByText(job.fileName)).toBeVisible();
  const another = step.getByRole('link', { name: 'Upload another file' });
  await expect(another).toHaveAttribute('href', `/exams/${examId}/import`);
  if (isPhoneProject(testInfo)) await expectNoSidewaysScroll(page);

  await step.getByRole('button', { name: 'Retry' }).click();
  await expect(step.getByRole('progressbar', { name: 'Import progress' })).toHaveAttribute(
    'aria-valuenow',
    '0',
  );
  await expect(step.getByText('0%', { exact: true })).toBeVisible();
  await expect(step.getByRole('alert')).toHaveCount(0);
  await expect(step.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  expect(state.retries).toBe(1);

  if (isPhoneProject(testInfo)) await expectNoSidewaysScroll(page);
});
