import { type Browser, devices, expect, type Page } from '@playwright/test';
import { createTeacher, signIn, WEB_URL } from './accounts';
import { buildExam, button, choose, publishedCard, readCode } from './exams';

/** Live session helpers shared by live.spec.ts and sessions.spec.ts. */

/** "482913" as the teacher's screens show it: "482 913". */
export const spaced = (value: string) => `${value.slice(0, 3)} ${value.slice(3)}`;

export interface LiveExam {
  teacher: Awaited<ReturnType<typeof createTeacher>>;
  code: string;
  livePath: string;
}

interface LiveExamOptions {
  minutes?: number;
  /** On by default, as in the builder. */
  allowLateJoin?: boolean;
}

/** A teacher publishes a live exam; answers its join code and the path of its live view. */
export async function publishLiveExam(
  browser: Browser,
  teacherName: string,
  title: string,
  { minutes = 15, allowLateJoin = true }: LiveExamOptions = {},
): Promise<LiveExam> {
  const context = await browser.newContext({ baseURL: WEB_URL });
  const page = await context.newPage();
  const teacher = await createTeacher(context.request, teacherName);
  await signIn(page, teacher);
  await buildExam(page, title, 'Which graph has no cycles?', 'Tree', { minutes });
  if (!allowLateJoin) {
    const lateJoin = page.getByRole('switch', { name: 'Allow late joining' });
    await expect(lateJoin).toBeChecked();
    // The publish page reads the saved draft.
    const saved = page.waitForResponse(
      (res) =>
        res.request().method() === 'PATCH' && /\/api\/exams\/[^/]+\/delivery$/.test(res.url()),
    );
    await lateJoin.click();
    expect((await saved).ok()).toBe(true);
    await expect(lateJoin).not.toBeChecked();
  }
  await page.getByRole('link', { name: 'Publish', exact: true }).click();
  await choose(page, 'Live in class');
  await button(page, 'Publish exam').click();
  await expect(publishedCard(page)).toContainText('Students can join now');
  const code = await readCode(page);

  // The exam's card links to its live view; the session id is only in that link.
  await page.goto('/exams');
  const href = await page
    .getByRole('link', { name: 'Open live view' })
    .first()
    .getAttribute('href');
  expect(href).toMatch(/^\/sessions\/[^/]+\/live$/);
  await context.close();
  return { teacher, code, livePath: href ?? '' };
}

/**
 * A student on their own phone joins with the /j/ link and lands in the waiting room. Callers
 * reset the join limit first (limits.ts, resetJoinLimit).
 */
export async function joinFromPhone(browser: Browser, code: string, name: string): Promise<Page> {
  const context = await browser.newContext({ ...devices['iPhone 14'], baseURL: WEB_URL });
  const page = await context.newPage();
  await page.goto(`/j/${code}`);
  await page.getByRole('textbox', { name: 'Your full name' }).fill(name);
  await button(page, 'Join exam').click();
  await expect(page).toHaveURL(new RegExp(`/exam/${code}/lobby$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`You’re in, ${name}`);
  return page;
}
