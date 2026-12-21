import { type APIRequestContext, expect, type Page } from '@playwright/test';
import { createTeacher, FROM_WEB, signIn, WEB_URL } from './accounts';
import { buildExam, button, choose, publishedCard, readCode } from './exams';
import { expectNoSidewaysScroll } from './helpers';
import { resetJoinLimit } from './limits';
import { test } from './test';

// Step 2.6: student join, no accounts. Runs on both projects; the student pages are built
// for the 390 px phone first. Copy from apps/web/src/features/join/messages.ts.

const TEACHER = 'Khadija Ndiaye';
const EXAM = 'Algorithms pop quiz';

/** "482913" as the teacher's screen shows it: "482 913". */
const spaced = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`;

let code: string;

// A teacher publishes one live exam per worker; every student test joins it.
test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  const context = await browser.newContext({ baseURL: WEB_URL });
  const page = await context.newPage();
  await signIn(page, await createTeacher(context.request, TEACHER));
  await buildExam(page, EXAM, 'Which structure is first in, first out?');
  await page.getByRole('link', { name: 'Publish', exact: true }).click();
  await choose(page, 'Live in class');
  await button(page, 'Publish exam').click();
  await expect(publishedCard(page)).toContainText('Students can join now');
  code = await readCode(page);
  await context.close();
});

// Lookups and joins share 10 a minute per IP, and every test runs from this computer.
test.beforeEach(() => resetJoinLimit());

const codeField = (page: Page) => page.getByRole('textbox', { name: 'Exam code' });
const nameField = (page: Page) => page.getByRole('textbox', { name: 'Your full name' });

async function expectExamFound(page: Page) {
  await expect(page.getByText('EXAM FOUND', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(EXAM);
  await expect(page.getByText(`${TEACHER} · 2 questions · 15 minutes`)).toBeVisible();
}

/** A code that no session has: the lookup answers CODE_NOT_FOUND. */
async function unusedCode(request: APIRequestContext): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
    if (candidate === code) continue;
    const res = await request.post('/api/student/lookup', {
      headers: FROM_WEB,
      data: { code: candidate },
    });
    if (res.status() === 404) return candidate;
  }
  throw new Error('Could not find an unused join code');
}

test('a student joins from /join with the code and a name', async ({ page }) => {
  await page.goto('/join');
  await expect(page.getByRole('heading', { level: 1, name: 'Student' })).toBeVisible();
  await expect(page.getByText('Enter the exam code your teacher gave you.')).toBeVisible();
  await expectNoSidewaysScroll(page);

  await codeField(page).fill(spaced(code));
  await button(page, 'Next').click();
  await expectExamFound(page);
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  await expectNoSidewaysScroll(page);

  await nameField(page).fill('Fatou Sow');
  await button(page, 'Join exam').click();
  await expect(page).toHaveURL(new RegExp(`/exam/${code}/lobby$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('You’re in, Fatou Sow');
  await expect(page.getByText('Waiting for your teacher to start the exam.')).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test('the /j/ link jumps straight to the name step', async ({ page }) => {
  await page.goto(`/j/${code}`);
  await expectExamFound(page);
  await expect(nameField(page)).toBeVisible();

  // Back keeps the code from the link.
  await button(page, 'Back').click();
  await expect(codeField(page)).toHaveValue(spaced(code));
});

test('a wrong code shows its card, and Try another code starts again', async ({
  page,
  request,
}) => {
  const wrong = await unusedCode(request);
  resetJoinLimit();
  await page.goto('/join');
  await codeField(page).fill(wrong);
  await button(page, 'Next').click();

  await expect(
    page.getByRole('heading', { level: 1, name: 'We couldn’t find that exam' }),
  ).toBeFocused();
  await expect(
    page.getByText(
      'Check the code with your teacher and try again. Codes are 6 digits, like 482 913.',
    ),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Go to homepage' })).toBeVisible();
  await expectNoSidewaysScroll(page);

  await button(page, 'Try another code').click();
  await expect(codeField(page)).toHaveValue('');
  await expect(page.getByRole('heading', { level: 1, name: 'Student' })).toBeFocused();
});

test('a name already in the session is refused', async ({ page, request }) => {
  // Another student, on another device, joined first.
  const first = await request.post('/api/student/join', {
    headers: FROM_WEB,
    data: { code, name: 'Aminata Fall' },
  });
  expect(first.status(), await first.text()).toBe(201);

  // Case doesn't make a different name.
  await page.goto(`/j/${code}`);
  await expectExamFound(page);
  await nameField(page).fill('aminata fall');
  await button(page, 'Join exam').click();
  await expect(
    page.getByText('Someone with this name has already joined. Add your surname or an initial.'),
  ).toBeVisible();
  await expect(nameField(page)).toHaveAttribute('aria-invalid', 'true');
  await expect(nameField(page)).toBeFocused();
  await expect(page).toHaveURL(new RegExp(`/j/${code}$`));
  await expectNoSidewaysScroll(page);
});

test('a student who comes too late, with late joining off, is told why', async ({ page }) => {
  // The API's side is in student.int-spec.ts; this is the card.
  await page.route('**/api/student/lookup', (route) =>
    route.fulfill({
      status: 409,
      json: { error: { code: 'LATE_JOIN_OFF', message: 'This exam has already started.' } },
    }),
  );
  await page.goto(`/j/${code}`);
  await expect(
    page.getByRole('heading', { level: 1, name: 'This exam has already started' }),
  ).toBeFocused();
  await expect(page.getByText(/Your teacher turned off joining late/)).toBeVisible();
  await expect(button(page, 'Join a different exam')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Go to homepage' })).toBeVisible();
  await expectNoSidewaysScroll(page);
});
