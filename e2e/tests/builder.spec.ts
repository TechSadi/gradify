import { expect, type Locator, type Page } from '@playwright/test';
import { createTeacher, signIn } from './accounts';
import { expectNoSidewaysScroll, isPhoneProject, WIDTHS } from './helpers';
import { test } from './test';

// Step 2.4: the exam builder. Runs on both projects.

const LONG_WORD = 'Entropieuntersuchung'.repeat(6);

const card = (page: Page, number: number) =>
  page.getByRole('article', { name: `Question ${number}`, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const isSaved = (page: Page) => expect(page.getByText('Draft · saved')).toBeVisible();
/** The radio itself is 1 px; teachers click its label. */
const tick = (question: Locator, answer: string) =>
  question.locator('label').filter({ hasText: answer }).click();

async function openNewExam(page: Page, title: string) {
  await page.goto('/exams/new');
  await page.getByLabel('Exam title').fill(title);
  await page.getByLabel('Time limit').fill('15');
  await page.getByRole('button', { name: 'Create exam' }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

async function addQuestion(page: Page, type: string, text: string) {
  await button(page, 'Add question').click();
  await page.getByRole('menuitem', { name: type }).click();
  await expect(field(page, 'Question text')).toBeFocused();
  await field(page, 'Question text').fill(text);
}

test('build an exam: it saves itself, and the checklist says what is missing', async ({
  page,
  request,
}) => {
  test.slow();
  await signIn(page, await createTeacher(request, 'Awa Diop'));
  await openNewExam(page, 'Data Structures quiz');
  const checklist = page.getByRole('region', { name: 'Publish checklist' });
  await expect(page.getByRole('heading', { name: 'No questions yet' })).toBeVisible();
  await expect(checklist).toContainText('Add at least one question.');
  await expectNoSidewaysScroll(page);

  // Multiple choice.
  await addQuestion(page, 'Multiple choice', 'Which structure is last in, first out?');
  await expect(checklist).toContainText('1 question needs an answer key');
  await expect(checklist).toContainText('1 question has an empty option');
  await field(page, 'Option 1').fill('Stack');
  await field(page, 'Option 2').fill('Stack');
  await button(page, 'Remove option 4').click();
  await button(page, 'Remove option 3').click();
  await expect(checklist).toContainText('Question 1 has two identical options');
  await field(page, 'Option 1').fill('Queue');
  await page.getByRole('radio', { name: 'Option 2 is correct' }).check({ force: true });
  await field(page, 'Points').fill('3');
  await expect(checklist).toContainText('Ready to publish');
  await expectNoSidewaysScroll(page);

  // True / false.
  await addQuestion(page, 'True / False', 'A tree is a graph.');
  await expect(checklist).toContainText('1 question needs an answer key');
  await tick(card(page, 2), 'True');

  // Fill in the blank.
  await addQuestion(page, 'Fill in the blank', 'Binary search is O(_____).');
  await field(page, 'Accepted answers').fill('log n');
  await field(page, 'Accepted answers').press('Enter');
  await field(page, 'Accepted answers').fill('logn');
  await field(page, 'Accepted answers').press('Enter');
  await page.getByRole('switch', { name: 'Ignore punctuation' }).click();
  await expect(checklist).toContainText('Ready to publish');
  await expect(page.getByRole('main')).toContainText('3 questions5 points15 minutes');
  await expectNoSidewaysScroll(page);

  // Delivery.
  await page.locator('label').filter({ hasText: 'Scheduled' }).click();
  await page.getByRole('switch', { name: 'Shuffle options' }).click();
  await isSaved(page);

  // Everything is there after a refresh, also what was typed right before it.
  await button(page, 'Edit question 2').click();
  await field(page, 'Question text').fill('Every tree is a graph.');
  await page.reload();
  await expect(card(page, 2)).toContainText('Every tree is a graph.');
  await expect(card(page, 1)).toContainText('Multiple choice·3 pts');
  await expect(card(page, 1).getByRole('radio', { name: 'Stack' })).toBeChecked();
  await expect(card(page, 2).getByRole('radio', { name: 'True' })).toBeChecked();
  await expect(card(page, 3)).toContainText('Accepted:log nlogn');
  await expect(page.getByRole('radio', { name: 'Scheduled' })).toBeChecked();
  await expect(page.getByRole('switch', { name: 'Shuffle options' })).not.toBeChecked();
  await expect(checklist).toContainText('Ready to publish');
  await button(page, 'Edit question 1').click();
  await button(page, 'Edit question 3').click();
  // The editor above has closed, and the sticky header doesn't cover the one that opened.
  const header = await page.getByRole('banner').boundingBox();
  const label = await page.getByText('Question text', { exact: true }).boundingBox();
  expect(label?.y).toBeGreaterThanOrEqual(header?.height ?? Infinity);
  await expect(page.getByRole('switch', { name: 'Ignore punctuation' })).toBeChecked();
  await button(page, 'Done question 3').click();

  // Settings.
  await button(page, 'Settings').click();
  const details = page.getByRole('dialog', { name: 'Exam details' });
  await expectNoSidewaysScroll(page);
  await details.getByLabel('Time limit').fill('30');
  await details.getByRole('button', { name: 'Save' }).click();
  await expect(details).toBeHidden();
  await expect(page.getByRole('main')).toContainText('30 minutes');
});

test('reorder, duplicate and delete questions', async ({ page, request }, testInfo) => {
  test.slow();
  await signIn(page, await createTeacher(request, 'Awa Diop'));
  await openNewExam(page, 'Sorting quiz');
  for (const [index, text] of ['First', 'Second', 'Third'].entries()) {
    await addQuestion(page, 'True / False', text);
    await tick(card(page, index + 1), 'True');
  }
  await button(page, 'Done question 3').click();

  const expectOrder = async (...texts: string[]) => {
    await expect(page.getByRole('main').getByRole('article')).toHaveCount(texts.length);
    for (const [index, text] of texts.entries()) {
      await expect(card(page, index + 1)).toContainText(text);
    }
  };

  // The announcement comes a moment before dnd-kit has measured the cards, and it ignores an arrow
  // key until then. Nobody types that fast; Playwright does.
  const expectPickedUp = async () => {
    await expect(page.getByText('Picked up question 1.')).toBeAttached();
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve)));
        }),
    );
  };

  // With the keyboard, and cancelled first.
  const handle = button(page, 'Reorder question 1');
  await handle.focus();
  await page.keyboard.press('Space');
  await expectPickedUp();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByText('Now at position 2 of 3.')).toBeAttached();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Cancelled. The question is back where it was.')).toBeAttached();
  await expectOrder('First', 'Second', 'Third');

  await page.keyboard.press('Space');
  await expectPickedUp();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByText('Now at position 2 of 3.')).toBeAttached();
  await page.keyboard.press('Space');
  await expectOrder('Second', 'First', 'Third');
  await isSaved(page);

  // With the mouse.
  if (!isPhoneProject(testInfo)) {
    const from = await button(page, 'Reorder question 3').boundingBox();
    const to = await button(page, 'Reorder question 1').boundingBox();
    if (!from || !to) throw new Error('The handles are not on screen');
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y, { steps: 10 });
    await page.mouse.up();
    await expectOrder('Third', 'Second', 'First');
  } else {
    await button(page, 'Edit question 3').click();
    await button(page, 'Move up').click();
    await button(page, 'Move up').click();
    await button(page, 'Done question 1').click();
    await expectOrder('Third', 'Second', 'First');
  }

  await button(page, 'Duplicate question 1').click();
  await expectOrder('Third', 'Third', 'Second', 'First');
  await button(page, 'Done question 2').click();

  await button(page, 'Delete question 3').click();
  const dialog = page.getByRole('dialog', { name: 'Delete this question?' });
  await expectNoSidewaysScroll(page);
  await dialog.getByRole('button', { name: 'Delete question' }).click();
  await expect(dialog).toBeHidden();
  await expectOrder('Third', 'Third', 'First');
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();

  await isSaved(page);
  await page.reload();
  await expectOrder('Third', 'Third', 'First');
  await expectNoSidewaysScroll(page);
});

test('the builder fits every width with long text', async ({ page, request }, testInfo) => {
  test.skip(isPhoneProject(testInfo), 'resizes the desktop browser');
  test.slow();
  await signIn(page, await createTeacher(request, 'Awa Diop'));
  await openNewExam(page, `Thermodynamics ${LONG_WORD}`);
  await addQuestion(page, 'Fill in the blank', LONG_WORD);
  await field(page, 'Accepted answers').fill(LONG_WORD.slice(0, 100));
  await field(page, 'Accepted answers').press('Enter');
  await addQuestion(page, 'Multiple choice', LONG_WORD);
  await field(page, 'Option 1').fill(LONG_WORD);

  const fitsEveryWidth = async (what: string) => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await test.step(`${what} at ${width} px`, () => expectNoSidewaysScroll(page));
    }
  };
  await fitsEveryWidth('multiple choice editor');
  await button(page, 'Edit question 1').click();
  await fitsEveryWidth('fill in the blank editor');
  await button(page, 'Done question 1').click();
  await fitsEveryWidth('cards');
});
