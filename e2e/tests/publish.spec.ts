import { expect, type Page, test } from '@playwright/test';
import { createTeacher, signIn } from './accounts';
import { expectNoSidewaysScroll, isPhoneProject, WIDTHS } from './helpers';

// Step 2.5: preview and publish. Runs on both projects.

const LONG_WORD = 'Entropieuntersuchung'.repeat(5);

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const publishedCard = (page: Page) => page.getByRole('region', { name: 'Published' });
/** The radio itself is 1 px; people click its label. */
const choose = (page: Page, text: string) =>
  page.locator('label').filter({ hasText: text }).click();

/** A new exam in the builder: one multiple choice and one true/false question, both answered. */
async function buildExam(page: Page, title: string, stem: string, option = 'Queue') {
  await page.goto('/exams/new');
  await page.getByLabel('Exam title').fill(title);
  await page.getByLabel('Time limit').fill('15');
  await button(page, 'Create exam').click();
  await expect(page).toHaveURL(/\/edit$/);

  await button(page, 'Add question').click();
  await page.getByRole('menuitem', { name: 'Multiple choice' }).click();
  await expect(page.getByRole('textbox', { name: 'Question text' })).toBeFocused();
  await page.getByRole('textbox', { name: 'Question text' }).fill(stem);
  await page.getByRole('textbox', { name: 'Option 1', exact: true }).fill(option);
  await page.getByRole('textbox', { name: 'Option 2', exact: true }).fill('Stack');
  await button(page, 'Remove option 4').click();
  await button(page, 'Remove option 3').click();
  await page.getByRole('radio', { name: 'Option 2 is correct' }).check({ force: true });

  await button(page, 'Add question').click();
  await page.getByRole('menuitem', { name: 'True / False' }).click();
  await expect(page.getByRole('textbox', { name: 'Question text' })).toBeFocused();
  await page.getByRole('textbox', { name: 'Question text' }).fill('A tree is a graph.');
  await page
    .getByRole('article', { name: 'Question 2' })
    .locator('label')
    .filter({ hasText: 'True' })
    .click();
  await expect(page.getByRole('region', { name: 'Publish checklist' })).toContainText(
    'Ready to publish',
  );
}

/** The code on the success card, as digits. */
async function readCode(page: Page): Promise<string> {
  const text = await publishedCard(page)
    .getByText(/^\d{3} \d{3}$/)
    .innerText();
  return text.replace(' ', '');
}

test('preview, publish on a schedule, then edit and publish live', async ({ page, request }) => {
  test.slow();
  await signIn(page, await createTeacher(request, 'Awa Diop'));
  await buildExam(page, 'Data Structures quiz', 'Which structure is last in, first out?');

  // What was typed right before leaving is in the preview.
  await page.getByRole('textbox', { name: 'Question text' }).fill('Every tree is a graph.');
  await page.getByRole('link', { name: 'Preview', exact: true }).click();
  await expect(page).toHaveURL(/\/preview$/);
  await expect(page.getByText('This is what students see. Nothing is saved.')).toBeVisible();
  await expect(page.getByRole('timer')).toHaveText('15:00');
  await choose(page, 'Queue');
  await expect(page.getByRole('radio', { name: 'Queue' })).toBeChecked();
  await button(page, 'Flag for review').click();
  await expectNoSidewaysScroll(page);
  await button(page, 'Next').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Every tree is a graph.');
  await expect(button(page, 'Question 1, answered, flagged')).toBeVisible();
  await button(page, 'Review and submit').click();
  await expect(page.getByText('This is a preview, so there is nothing to submit.')).toBeVisible();
  await page.getByRole('link', { name: 'Back to questions' }).click();

  // Scheduled for next year.
  await page.getByRole('link', { name: 'Publish', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings and publish' })).toBeVisible();
  await choose(page, 'Scheduled (homework or exam window)');
  await button(page, 'Publish exam').click();
  await expect(page.getByLabel('Opens')).toBeFocused();
  await expectNoSidewaysScroll(page);
  const year = new Date().getFullYear() + 1;
  await page.getByLabel('Opens').fill(`${year}-03-12T09:00`);
  await page.getByLabel('Closes').fill(`${year}-03-12T11:00`);
  await choose(page, 'Strict');
  await expect(
    page.getByText('Standard, plus full screen and one device at a time.'),
  ).toBeVisible();
  await expect(page.getByText('Schedule and time limit set')).toBeVisible();
  await expectNoSidewaysScroll(page);
  await button(page, 'Publish exam').click();

  await expect(publishedCard(page)).toBeFocused();
  await expect(publishedCard(page)).toContainText(/Opens .* 12 Mar .*, 09:00/);
  const firstCode = await readCode(page);
  await expect(publishedCard(page)).toContainText(`/j/${firstCode}`);
  const qr = page.getByRole('img', { name: 'QR code of the exam link' });
  await expect(qr).toBeVisible();
  // Drawn, so the content security policy let it through.
  expect(await qr.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await expectNoSidewaysScroll(page);

  // Back later: the notice shows what is already planned.
  await page.reload();
  const spaced = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`;
  await expect(page.getByRole('note')).toContainText('This exam is already scheduled.');
  await expect(page.getByRole('note')).toContainText(`code ${spaced(firstCode)}`);
  await expect(page.getByRole('radio', { name: 'Strict' })).toBeChecked();

  // Edit, then publish live: another session with another code.
  await page.getByRole('link', { name: 'Back to questions' }).click();
  await button(page, 'Edit question 2').click();
  await page.getByRole('textbox', { name: 'Question text' }).fill('A heap is a tree.');
  await page.getByRole('link', { name: 'Publish', exact: true }).click();
  await choose(page, 'Live in class');
  await button(page, 'Publish exam').click();
  await expect(publishedCard(page)).toContainText('Students can join now');
  expect(await readCode(page)).not.toBe(firstCode);

  await page.goto('/exams');
  await expect(page.getByRole('main')).toContainText('Live');
});

test('both pages fit every width with long text', async ({ page, request }, testInfo) => {
  test.skip(isPhoneProject(testInfo), 'resizes the desktop browser');
  test.slow();
  await signIn(page, await createTeacher(request, 'Awa Diop'));
  await buildExam(page, `Thermodynamics ${LONG_WORD}`, LONG_WORD, LONG_WORD);

  const fitsEveryWidth = async (what: string) => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await test.step(`${what} at ${width} px`, () => expectNoSidewaysScroll(page));
    }
  };
  await page.getByRole('link', { name: 'Preview', exact: true }).click();
  await expect(page.getByRole('timer')).toBeVisible();
  await fitsEveryWidth('preview');

  await page.getByRole('link', { name: 'Back to questions' }).click();
  await page.getByRole('link', { name: 'Publish', exact: true }).click();
  await choose(page, 'Scheduled (homework or exam window)');
  await choose(page, 'Strict');
  await fitsEveryWidth('settings');

  await choose(page, 'Live in class');
  await button(page, 'Publish exam').click();
  await expect(publishedCard(page)).toBeVisible();
  await fitsEveryWidth('published');
});
