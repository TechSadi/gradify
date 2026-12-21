import { expect, type Page } from '@playwright/test';
import { createTeacher, signIn } from './accounts';
import { expectNoSidewaysScroll, isPhoneProject, WIDTHS } from './helpers';
import { test } from './test';

// Step 2.3: My exams, Create a new exam and the dashboard's exams. Runs on both projects.

const LONG_TITLE = `Introduction to Thermodynamics ${'Entropieuntersuchung'.repeat(4)}`;

const card = (page: Page, title: string) =>
  page.getByRole('main').getByRole('article', { name: title, exact: true });

async function openExams(page: Page) {
  await page.goto('/exams');
  await expect(page.getByRole('heading', { level: 1, name: 'My exams' })).toBeVisible();
}

async function fillDetails(page: Page, title: string, course: string) {
  await page.getByLabel('Exam title').fill(title);
  await page.getByLabel('Course or class').fill(course);
  await page.getByLabel('Time limit').fill('20');
  await expectNoSidewaysScroll(page);
}

test('create, duplicate, find and delete exams; every list follows', async ({ page, request }) => {
  test.slow();
  await signIn(page, await createTeacher(request, 'Awa Diop'));

  // Nothing yet, so there is nothing to duplicate either.
  await openExams(page);
  await expect(page.getByRole('heading', { name: 'No exams yet' })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await page.getByRole('main').getByRole('link', { name: 'New exam' }).first().click();
  await expect(page).toHaveURL('/exams/new');
  await expect(page.getByRole('radio', { name: 'Import PDF or Word' })).toBeDisabled();
  await expect(page.getByRole('radio', { name: 'Duplicate an exam' })).toBeDisabled();

  // Create from scratch: missing fields first, then the builder opens.
  await page.getByRole('button', { name: 'Create exam' }).click();
  await expect(page.getByText('Add an exam title.')).toBeVisible();
  await fillDetails(page, LONG_TITLE, 'PHYS 110');
  await page.getByLabel('Instructions for students').fill('Answer all questions.');
  await page.getByRole('button', { name: 'Create exam' }).click();
  await expect(page).toHaveURL(/\/exams\/[0-9a-f-]{36}\/edit$/);

  // It is on My exams and on the dashboard.
  await openExams(page);
  await expect(card(page, LONG_TITLE)).toContainText('PHYS 110 · Not set');
  await expect(card(page, LONG_TITLE)).toContainText('0 questions20 minNot published');
  await expectNoSidewaysScroll(page);
  await page.goto('/dashboard');
  const table = page.getByRole('table');
  await expect(table.getByRole('link', { name: LONG_TITLE })).toBeVisible();
  await expectNoSidewaysScroll(page);

  // Duplicate from /exams/new, with another title.
  await page.goto('/exams/new');
  await page.getByText('Duplicate an exam').click();
  await page.getByLabel('Exam to duplicate').selectOption({ index: 1 });
  await expect(page.getByLabel('Exam title')).toHaveValue(/ \(copy\)$/);
  await expect(page.getByLabel('Instructions for students')).toHaveValue('Answer all questions.');
  await expectNoSidewaysScroll(page);
  await page.getByLabel('Exam title').fill('Optics quiz');
  await page.getByRole('button', { name: 'Create exam' }).click();
  await expect(page).toHaveURL(/\/edit$/);

  // Duplicate from the card: the list updates in place.
  await openExams(page);
  await page.getByRole('button', { name: 'More actions for Optics quiz' }).click();
  await expectNoSidewaysScroll(page);
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect(page.getByText('“Optics quiz (copy)” created.')).toBeVisible();
  await expect(page.getByRole('main').getByRole('article')).toHaveCount(3);

  // Filter and search.
  await page.getByRole('searchbox', { name: 'Search exams or courses' }).fill('optics');
  await expect(page.getByRole('main').getByRole('article')).toHaveCount(2);
  await page.getByRole('tab', { name: 'Closed' }).click();
  await expect(page.getByRole('heading', { name: 'No exams match your search' })).toBeVisible();
  await page.getByRole('tab', { name: 'Drafts' }).click();

  // Delete: cancel first, with the focus back on the menu button.
  const menuButton = page.getByRole('button', { name: 'More actions for Optics quiz (copy)' });
  const dialog = page.getByRole('dialog', { name: 'Delete this exam?' });
  await menuButton.click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(dialog).toContainText('Optics quiz (copy)');
  await expectNoSidewaysScroll(page);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(menuButton).toBeFocused();
  await expect(card(page, 'Optics quiz (copy)')).toBeVisible();

  await menuButton.click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await dialog.getByRole('button', { name: 'Delete exam' }).click();
  await expect(dialog).toBeHidden();
  await expect(card(page, 'Optics quiz (copy)')).toBeHidden();
  await page.reload();
  await expect(page.getByRole('main').getByRole('article')).toHaveCount(2);

  // The dashboard follows, through the app's own navigation.
  await page
    .getByRole('link', { name: /^(Home|Overview)$/ })
    .filter({ visible: true })
    // Not click(): on phones the Next.js dev tools button covers the Home tab.
    .press('Enter');
  await expect(table.getByRole('row')).toHaveCount(3);
});

test('exam pages with content fit every width', async ({ page, request }, testInfo) => {
  test.skip(isPhoneProject(testInfo), 'resizes the desktop browser');
  test.slow();
  await signIn(page, await createTeacher(request, 'Awa Diop'));
  await page.goto('/exams/new');
  await fillDetails(page, LONG_TITLE, 'PHYS 110');
  await page.getByRole('button', { name: 'Create exam' }).click();
  await expect(page).toHaveURL(/\/edit$/);

  for (const route of ['/exams', '/dashboard', '/exams/new']) {
    await page.goto(route);
    const content = route === '/exams/new' ? 'Exam details' : LONG_TITLE;
    await expect(page.getByText(content).first()).toBeVisible();
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await test.step(`${route} at ${width} px`, () => expectNoSidewaysScroll(page));
    }
  }
});
