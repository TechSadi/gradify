import { type Browser, expect, type Page } from '@playwright/test';
import { createTeacher, signIn, WEB_URL } from './accounts';
import {
  buildExam,
  button,
  choose,
  chooseMonitoring,
  type MonitoringChoice,
  publishedCard,
  readCode,
} from './exams';

/** A scheduled exam for the student specs (exam.spec.ts, done.spec.ts). */

/** Publishes the exam; the done page names them. */
export const TEACHER = 'Ousmane Ba';
export const EXAM = 'Data structures homework';
export const INSTRUCTIONS = 'Answer every question.\nYou can come back to flagged ones.';
export const MCQ = 'Which structure is first in, first out?';
/** buildExam's true/false question. */
export const TRUE_FALSE = 'A tree is a graph.';
export const BLANK = 'Binary search runs in O(_____) time.';

/** "2026-12-19T09:05" in this computer's time zone, which the browser shares. */
export function localDateTime(date: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(
    date.getHours(),
  )}:${two(date.getMinutes())}`;
}

export interface ExamWindow {
  opens: Date;
  closes: Date;
}

const openNow = (): ExamWindow => ({
  opens: new Date(Date.now() - 60 * 60_000),
  closes: new Date(Date.now() + 3 * 60 * 60_000),
});

/**
 * A teacher publishes a scheduled exam, open from an hour ago to three hours from now. Without
 * `monitoring` the form's own level stays (Standard).
 */
export async function publishScheduledExam(
  browser: Browser,
  minutes: number,
  monitoring?: MonitoringChoice,
): Promise<string> {
  const context = await browser.newContext({ baseURL: WEB_URL });
  const page = await context.newPage();
  await signIn(page, await createTeacher(context.request, TEACHER));
  const code = await buildAndPublishScheduledExam(page, minutes, openNow, monitoring);
  await context.close();
  return code;
}

/**
 * On a signed-in teacher's page: builds the 3-question exam (multiple choice, true/false, fill
 * in the blank), publishes it Scheduled, by default from an hour ago to three hours from now, and
 * answers its join code. `windowOf` runs once the exam is built, so a window a minute away isn't
 * spent on building. The form takes whole minutes.
 */
export async function buildAndPublishScheduledExam(
  page: Page,
  minutes: number,
  windowOf: () => ExamWindow = openNow,
  monitoring?: MonitoringChoice,
): Promise<string> {
  await buildExam(page, EXAM, MCQ, 'Queue', { minutes, instructions: INSTRUCTIONS });

  await button(page, 'Add question').click();
  await page.getByRole('menuitem', { name: 'Fill in the blank' }).click();
  const stem = page.getByRole('textbox', { name: 'Question text', exact: true });
  await expect(stem).toBeFocused();
  await stem.fill(BLANK);
  const accepted = page.getByRole('textbox', { name: 'Accepted answers', exact: true });
  await accepted.fill('log n');
  await accepted.press('Enter');
  await expect(page.getByRole('region', { name: 'Publish checklist' })).toContainText(
    'Ready to publish',
  );

  await page.getByRole('link', { name: 'Publish', exact: true }).click();
  await choose(page, 'Scheduled (homework or exam window)');
  const { opens, closes } = windowOf();
  await page.getByLabel('Opens').fill(localDateTime(opens));
  await page.getByLabel('Closes').fill(localDateTime(closes));
  if (monitoring) await chooseMonitoring(page, monitoring);
  await button(page, 'Publish exam').click();
  await expect(publishedCard(page)).toBeFocused();
  return readCode(page);
}

/** Joins with the /j/ link; a scheduled session opens /exam/[code], not the lobby. */
export async function join(page: Page, code: string, name: string) {
  await page.goto(`/j/${code}`);
  await page.getByRole('textbox', { name: 'Your full name' }).fill(name);
  await button(page, 'Join exam').click();
  await expect(page).toHaveURL(new RegExp(`/exam/${code}$`));
}

const stemHeading = (page: Page) => page.getByRole('heading', { level: 1 });

/**
 * Answers the question on screen, whichever it is: the questions are shuffled. 'Queue' is wrong
 * (the key is 'Stack'); the other two answers are right.
 */
export async function answerCurrent(page: Page, option: 'Queue' | 'Stack' = 'Queue') {
  const stem = await stemHeading(page).innerText();
  if (stem.includes('first in, first out')) {
    await page.locator('label').filter({ hasText: option }).click();
  } else if (stem.includes('tree')) {
    await page.locator('label').filter({ hasText: 'True' }).click();
  } else {
    await page.getByRole('textbox', { name: 'Your answer' }).fill('log n');
  }
}

/** The answer on screen is the one answerCurrent gave. */
export async function expectAnswered(page: Page) {
  const stem = await stemHeading(page).innerText();
  if (stem.includes('first in, first out')) {
    await expect(page.getByRole('radio', { name: 'Queue' })).toBeChecked();
  } else if (stem.includes('tree')) {
    await expect(page.getByRole('radio', { name: 'True' })).toBeChecked();
  } else {
    await expect(page.getByRole('textbox', { name: 'Your answer' })).toHaveValue('log n');
  }
}
