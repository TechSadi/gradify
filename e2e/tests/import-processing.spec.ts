import { expect } from '@playwright/test';
import { createTeacher, signIn } from './accounts';
import { expectNoSidewaysScroll, isPhoneProject } from './helpers';
import {
  A4,
  createImportExam,
  fakeJob,
  fakeReview,
  IMPORT_FAILED,
  jobView,
  openJob,
  reviewDrafts,
  reviewJobView,
} from './imports';
import { test } from './test';

// Step 4.4: Import PDF or Word, the Processing step and what follows it. The e2e stack has no
// Backblaze B2 and no import worker, so GET /api/imports/:id (and the retry) are answered by
// page.route with each state of the job; live socket progress is checked by hand. Creating the
// exam is real. Both projects; the sideways-scroll checks run at 390 px. The Review step itself
// is import-review.spec.ts.

const FOOTER = 'This usually takes under a minute. You can leave this page.';
const ROWS = [
  'File uploaded',
  'Reading scanned pages (OCR)',
  'Finding questions and answer options',
  'Matching the answer key',
];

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
  const job = reviewJobView(examId, {
    stage: 'matching_key',
    pageCount: 4,
    pageSizes: [A4, A4, A4, A4],
    draftCount: 14,
  });
  await fakeReview(page, job, reviewDrafts());
  await openJob(page, job);

  const stepper = page.getByRole('list', { name: 'Import steps' });
  await expect(stepper).toContainText('✓Upload✓Processing3Review questions');
  await expect(stepper.locator('[aria-current="step"]')).toHaveText('3Review questions');

  const review = page.getByRole('region', { name: 'Review questions' });
  await expect(
    review.getByText('We found 14 questions. 2 need your attention before you can add them.'),
  ).toBeVisible();
  await expect(review.getByRole('article')).toHaveCount(3);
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
