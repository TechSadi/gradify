import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { createTeacher, signIn } from './accounts';
import { expectNoSidewaysScroll, isPhoneProject, WIDTHS } from './helpers';
import {
  createImportExam,
  fakeReview,
  IMPORT_FAILED,
  openJob,
  reviewDrafts,
  reviewJobView,
} from './imports';
import { test } from './test';

// Step 4.5: the Review step of an import, the original page beside the drafts. The import API
// (and the signed page pictures on Backblaze B2) are answered by page.route over drafts kept in
// memory (imports.ts, fakeReview); the exam and the builder it opens are real. Both projects:
// the phone checks 390 px, the desktop browser every width in WIDTHS.

const card = (page: Page, number: number) =>
  page.getByRole('article', { name: `Question ${number}`, exact: true });
const box = (page: Page, number: number) =>
  page.getByRole('button', { name: `Question ${number}`, exact: true });
/** The flag pills; a card with nothing to check has none. */
const badges = (page: Page, number: number) =>
  card(page, number).getByRole('list', { name: 'Things to check' }).getByRole('listitem');
const viewerTitle = (page: Page, text: string) => page.getByRole('heading', { name: text });
const footerCount = (page: Page) => page.getByText(/questions? approved$/);
/** The radio itself is 1 px; teachers click its label. */
const tick = (question: Locator, answer: string) =>
  question.locator('label').filter({ hasText: answer }).click();

/** No sideways scroll: at 390 px on the phone, at every width on the desktop browser. */
async function fitsEveryWidth(page: Page, testInfo: TestInfo, what: string) {
  if (isPhoneProject(testInfo)) return expectNoSidewaysScroll(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await test.step(`${what} at ${width} px`, () => expectNoSidewaysScroll(page));
  }
  await page.setViewportSize({ width: 1280, height: 720 });
}

async function openReview(page: Page, request: Parameters<typeof createTeacher>[0], name: string) {
  await signIn(page, await createTeacher(request, name));
  const examId = await createImportExam(page);
  const drafts = reviewDrafts();
  const job = reviewJobView(examId);
  const state = await fakeReview(page, job, drafts);
  return { examId, drafts, job, state };
}

test('review shows the original page beside the drafts, with their flags', async ({
  page,
  request,
}, testInfo) => {
  test.slow();
  const { job, state } = await openReview(page, request, 'Fatou Ceesay');
  await openJob(page, job);

  const stepper = page.getByRole('list', { name: 'Import steps' });
  await expect(stepper.locator('[aria-current="step"]')).toHaveText('3Review questions');
  await expect(
    page.getByText('We found 3 questions. 2 need your attention before you can add them.'),
  ).toBeVisible();

  // The viewer: page 1 of 2, its picture from the signed URL, a box per question on it.
  await expect(viewerTitle(page, 'Original · page 1 of 2')).toBeVisible();
  const picture = page.getByRole('img', { name: 'Page 1 of the original file' });
  await expect(picture).toBeVisible();
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
    .toBe(1);
  expect(state.sent).toContainEqual({ method: 'GET', path: '/pages/1', body: undefined });
  await expect(box(page, 1)).toBeVisible();
  await expect(box(page, 2)).toBeVisible();
  await expect(box(page, 3)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Previous page' })).toBeDisabled();

  // The cards: a pill per flag to check; a missing answer is the builder's warning instead.
  await expect(page.getByRole('article')).toHaveCount(3);
  await expect(card(page, 1)).toContainText('01 · Multiple choice');
  await expect(badges(page, 1)).toHaveCount(0);
  await expect(card(page, 1)).toContainText('Choose the correct answer.');
  await expect(badges(page, 2)).toHaveText(['Check OCR text', 'Low confidence']);
  await expect(badges(page, 3)).toHaveCount(0);
  await expect(page.getByText(/Looks good|Confidence \d+%|No answer key found/)).toHaveCount(0);
  await expect(footerCount(page)).toHaveText('0 of 3 questions approved');
  await expect(page.getByRole('button', { name: 'Add 0 questions to exam' })).toBeDisabled();
  await expect(card(page, 1)).toHaveAttribute('aria-current', 'true');
  await expect(box(page, 1)).toHaveAttribute('aria-pressed', 'true');

  await expectNoA11yViolations(page, { label: 'import review' });

  // A box on the page selects its card and brings it into view.
  await box(page, 2).click();
  await expect(box(page, 2)).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page, 2)).toHaveAttribute('aria-current', 'true');
  await expect(card(page, 2)).toBeFocused();
  await expect(card(page, 2)).toBeInViewport();

  // A card on another page turns the viewer to it.
  await card(page, 3).getByText('The formula of water is _____.').click();
  await expect(viewerTitle(page, 'Original · page 2 of 2')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Page 2 of the original file' })).toBeVisible();
  await expect(box(page, 3)).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page, 3)).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('button', { name: 'Next page' })).toBeDisabled();

  await fitsEveryWidth(page, testInfo, 'review');
});

test('set an answer, approve, remove, approve all, then add the questions to the exam', async ({
  page,
  request,
}) => {
  test.slow();
  const { examId, drafts, job, state } = await openReview(page, request, 'Lamin Jallow');
  const [mcq, trueFalse, blank] = drafts;
  state.invalid.set(blank.id, ['Question 3 needs at least one accepted answer.']);
  await openJob(page, job);

  // The flagged multiple choice question has no answer key: tick one, it saves at once.
  const patched = page.waitForRequest(
    (sent) => sent.method() === 'PATCH' && sent.url().endsWith(`/drafts/${mcq.id}`),
  );
  await tick(card(page, 1), 'Propane');
  const body = (await patched).postDataJSON() as Record<string, unknown>;
  expect(body).toMatchObject({
    type: 'mcq',
    stem: 'Which of these is an alkane?',
    correct: { optionId: 'o2' },
    points: 1,
  });
  await expect(card(page, 1).getByRole('radio', { name: 'Propane' })).toBeChecked();

  await page.getByRole('button', { name: 'Approve question 1', exact: true }).click();
  await expect(card(page, 1).getByText('Approved', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve question 1' })).toHaveCount(0);
  await expect(footerCount(page)).toHaveText('1 of 3 questions approved');
  await expect(page.getByRole('button', { name: 'Add 1 question to exam' })).toBeEnabled();

  // The server refuses a draft that isn't ready: its reasons show on the card.
  await page.getByRole('button', { name: 'Approve question 3', exact: true }).click();
  await expect(card(page, 3)).toContainText('Question 3 needs at least one accepted answer.');
  await expect(card(page, 3).getByText('Approved', { exact: true })).toHaveCount(0);
  await expect(footerCount(page)).toHaveText('1 of 3 questions approved');

  // Remove asks first.
  await page.getByRole('button', { name: 'Remove question 2', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Remove this question?' });
  await expect(dialog).toContainText(
    'Question 2 won’t be added to your exam. You can’t undo this.',
  );
  await dialog.getByRole('button', { name: 'Remove question', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('article')).toHaveCount(2);
  await expect(page.getByText('Question 2 removed.')).toHaveText('Question 2 removed.');
  expect(state.sent).toContainEqual({
    method: 'DELETE',
    path: `/drafts/${trueFalse.id}`,
    body: undefined,
  });
  await expect(footerCount(page)).toHaveText('1 of 2 questions approved');

  // Approve all remaining: the server approves the rest (the blank, now accepted).
  state.invalid.clear();
  await page.getByRole('button', { name: 'Approve all remaining' }).click();
  await expect(page.getByText('Approved 1 question.', { exact: true })).toHaveText(
    'Approved 1 question.',
  );
  await expect(footerCount(page)).toHaveText('2 of 2 questions approved');
  await expect(page.getByRole('button', { name: 'Approve all remaining' })).toBeDisabled();

  // Add 2 questions to exam: the builder opens with the exam.
  await page.getByRole('button', { name: 'Add 2 questions to exam' }).click();
  await expect(page).toHaveURL(`/exams/${examId}/edit`);
  await expect(page.getByRole('heading', { level: 1, name: 'Biology midterm' })).toBeVisible();
  expect(state.sent.filter(({ path }) => path === '/add-to-exam')).toHaveLength(1);
});

test('approve all says how many still need fixing', async ({ page, request }) => {
  const { job } = await openReview(page, request, 'Isatou Touray');
  await openJob(page, job);

  // The multiple choice question has no correct answer, so the server leaves it pending.
  await page.getByRole('button', { name: 'Approve all remaining' }).click();
  await expect(
    page.getByText('Approved 2 questions. 1 needs fixing first.', { exact: true }),
  ).toHaveText('Approved 2 questions. 1 needs fixing first.');
  await expect(footerCount(page)).toHaveText('2 of 3 questions approved');
  await expect(page.getByRole('button', { name: 'Approve question 1', exact: true })).toBeVisible();
});

test('a Word import shows the original text of the selected question', async ({
  page,
  request,
}, testInfo) => {
  await signIn(page, await createTeacher(request, 'Musa Bah'));
  const examId = await createImportExam(page);
  const drafts = reviewDrafts().map((draft) => ({ ...draft, page: 1, bbox: null }));
  const job = reviewJobView(examId, {
    fileName: 'Biology midterm 2026.docx',
    kind: 'docx',
    pageCount: 1,
    scanned: false,
    pageSizes: null,
  });
  const state = await fakeReview(page, job, drafts);
  await openJob(page, job);

  const viewer = page.getByRole('region', { name: 'Original text' });
  await expect(viewer.getByRole('heading', { name: 'Original text' })).toBeVisible();
  await expect(viewer).toContainText('1. Which of these is an alkane?');
  await card(page, 2).getByText('Methane is a gas at room temperature.').click();
  await expect(viewer).toContainText('2. Methane is a gas at room temperature.');
  await expect(page.getByRole('img', { name: /of the original file/ })).toHaveCount(0);
  expect(state.sent.some(({ path }) => path.startsWith('/pages/'))).toBe(false);

  if (isPhoneProject(testInfo)) await expectNoSidewaysScroll(page);
});

test('a page over the monthly scan limit says it was not read', async ({ page, request }) => {
  await signIn(page, await createTeacher(request, 'Ousman Sowe'));
  const examId = await createImportExam(page);
  const drafts = reviewDrafts().slice(0, 2);
  const job = reviewJobView(examId, { draftCount: 2, skippedPages: [2] });
  const state = await fakeReview(page, job, drafts);
  await openJob(page, job);

  await expect(page.getByRole('img', { name: 'Page 1 of the original file' })).toBeVisible();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(viewerTitle(page, 'Original · page 2 of 2')).toBeVisible();
  await expect(page.getByText('Not read: monthly scan limit reached')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Page 2 of the original file' })).toHaveCount(0);
  expect(state.sent.some(({ path }) => path === '/pages/2')).toBe(false);
});

test('a failed import keeps what it found: review it, with a banner that says it stopped', async ({
  page,
  request,
}, testInfo) => {
  test.slow();
  await signIn(page, await createTeacher(request, 'Haddy Faal'));
  const examId = await createImportExam(page);
  const drafts = reviewDrafts().slice(0, 2);
  const job = reviewJobView(examId, {
    status: 'failed',
    stage: 'ocr',
    progress: 40,
    errorCode: 'IMPORT_FAILED',
    canRetry: true,
    draftCount: 2,
  });
  await fakeReview(page, job, drafts);
  await openJob(page, job);

  const failed = page.getByRole('region', { name: 'Processing' });
  await expect(failed.getByRole('alert')).toHaveText(IMPORT_FAILED);
  await expect(failed.getByText('We found 2 questions before this stopped.')).toBeVisible();
  await expect(failed.getByRole('button', { name: 'Retry' })).toBeVisible();
  await expect(failed.getByRole('link', { name: 'Upload another file' })).toHaveAttribute(
    'href',
    `/exams/${examId}/import`,
  );
  await fitsEveryWidth(page, testInfo, 'failed with drafts');

  await failed.getByRole('button', { name: 'Review what was found' }).click();
  const review = page.getByRole('region', { name: 'Review questions' });
  await expect(
    review.getByText('This import stopped early. These are the questions found before it stopped.'),
  ).toBeVisible();
  await expect(review.getByRole('button', { name: 'Retry' })).toBeVisible();
  await expect(review.getByRole('article')).toHaveCount(2);
  await expect(
    page.getByRole('list', { name: 'Import steps' }).locator('[aria-current="step"]'),
  ).toHaveText('3Review questions');
  await fitsEveryWidth(page, testInfo, 'stopped early review');
});

test('an import whose questions were added links to the builder', async ({
  page,
  request,
}, testInfo) => {
  await signIn(page, await createTeacher(request, 'Kebba Touray'));
  const examId = await createImportExam(page);
  const job = reviewJobView(examId, { status: 'done', canReview: false, approvedCount: 3 });
  await fakeReview(page, job, []);
  await openJob(page, job);

  const done = page.getByRole('region', { name: 'Review questions' });
  await expect(done.getByText('These questions were added to your exam.')).toBeVisible();
  await expect(done.getByRole('link', { name: 'Open the builder' })).toHaveAttribute(
    'href',
    `/exams/${examId}/edit`,
  );
  await fitsEveryWidth(page, testInfo, 'done');
});
