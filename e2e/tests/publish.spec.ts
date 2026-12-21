import { expect } from '@playwright/test';
import { createTeacher, signIn } from './accounts';
import { buildExam, button, choose, publishedCard, readCode } from './exams';
import { expectNoSidewaysScroll, isPhoneProject, WIDTHS } from './helpers';
import { test } from './test';

// Step 2.5: preview and publish. Runs on both projects.

const LONG_WORD = 'Entropieuntersuchung'.repeat(5);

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

  // Back later, from the exam's card: the notice shows what is already planned.
  await page.goto('/exams');
  await expectNoSidewaysScroll(page);
  await page.getByRole('link', { name: /^Publish again/ }).click();
  await expect(page).toHaveURL(/\/publish$/);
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
