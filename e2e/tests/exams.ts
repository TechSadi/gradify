import { expect, type Page } from '@playwright/test';

/** Builder and publish helpers shared by the teacher and student specs. */

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
export const publishedCard = (page: Page) => page.getByRole('region', { name: 'Published' });
/** The radio itself is 1 px; people click its label. */
export const choose = (page: Page, text: string) =>
  page.locator('label').filter({ hasText: text }).click();

interface ExamDetails {
  /** In minutes. */
  minutes?: number;
  instructions?: string;
}

/**
 * A new exam in the builder: one multiple choice and one true/false question, both answered.
 * Opens /exams/new unless the page is already there (after "Create my first exam").
 */
export async function buildExam(
  page: Page,
  title: string,
  stem: string,
  option = 'Queue',
  { minutes = 15, instructions }: ExamDetails = {},
) {
  if (new URL(page.url()).pathname !== '/exams/new') await page.goto('/exams/new');
  await expect(button(page, 'Create exam')).toBeEnabled();
  await page.getByLabel('Exam title').fill(title);
  await page.getByLabel('Time limit').fill(String(minutes));
  if (instructions) await page.getByLabel('Instructions for students').fill(instructions);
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

/** Browser monitoring on the publish page (docs/ARCHITECTURE.md, Monitoring). */
export interface MonitoringChoice {
  level: 'Off' | 'Standard' | 'Strict';
  /** Strict only: submit the exam at this many violations. Left out: never. */
  submitAfter?: number;
}

/** On the publish page: picks the monitoring level, and the auto-submit number in Strict. */
export async function chooseMonitoring(page: Page, { level, submitAfter }: MonitoringChoice) {
  const levels = page.getByRole('radiogroup', { name: 'Browser monitoring' });
  await levels.locator('label').filter({ hasText: level }).click();
  await expect(levels.getByRole('radio', { name: level, exact: true })).toBeChecked();
  if (submitAfter !== undefined) {
    await page.getByLabel('Auto-submit after this many violations').fill(String(submitAfter));
  }
}

/** The code on the success card, as digits. */
export async function readCode(page: Page): Promise<string> {
  const text = await publishedCard(page)
    .getByText(/^\d{3} \d{3}$/)
    .innerText();
  return text.replace(' ', '');
}
