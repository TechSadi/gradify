import { type APIRequestContext, expect, type Page } from '@playwright/test';
import { createTeacher, FROM_WEB, signIn } from './accounts';
import { button, choose } from './exams';
import { expectNoSidewaysScroll, isPhoneProject } from './helpers';
import { resetJoinLimit, resetSignInLimit } from './limits';
import { joinFromPhone } from './live';
import { test } from './test';

// Step 3.6: each student gets their own question and option order, a refresh keeps it, and the
// same answers get the same score (docs/ARCHITECTURE.md, Randomization). Two real phones in one
// live exam. The exam is made through the API: buildExam's two questions would often come out in
// the same order on both phones by chance; eight questions do so once in 40,320 runs.

const TEACHER = 'Seynabou Gueye';
const EXAM = 'Capitals of West Africa';
const STUDENTS = ['Binta Camara', 'Lamine Touré'] as const;

interface Question {
  stem: string;
  options: string[];
  correct: string;
  /** What both students choose. */
  chosen: string;
}

// Question n is worth n points, so marking a wrong question right (or the reverse) always
// changes the score. Questions 3 and 6 are answered wrong: 36 - 3 - 6 = 27.
const QUESTIONS: Question[] = [
  ['Senegal', ['Dakar', 'Thiès', 'Touba', 'Kaolack'], 'Dakar', 'Dakar'],
  ['Mali', ['Ségou', 'Bamako', 'Mopti', 'Gao'], 'Bamako', 'Bamako'],
  ['Ghana', ['Kumasi', 'Tamale', 'Accra', 'Tema'], 'Accra', 'Kumasi'],
  ['Guinea', ['Kankan', 'Labé', 'Kindia', 'Conakry'], 'Conakry', 'Conakry'],
  ['Togo', ['Lomé', 'Sokodé', 'Kara', 'Atakpamé'], 'Lomé', 'Lomé'],
  ['Niger', ['Zinder', 'Niamey', 'Maradi', 'Agadez'], 'Niamey', 'Agadez'],
  ['Liberia', ['Buchanan', 'Ganta', 'Monrovia', 'Gbarnga'], 'Monrovia', 'Monrovia'],
  ['Sierra Leone', ['Kenema', 'Makeni', 'Koidu', 'Freetown'], 'Freetown', 'Freetown'],
].map(([country, options, correct, chosen]) => ({
  stem: `What is the capital of ${country as string}?`,
  options: options as string[],
  correct: correct as string,
  chosen: chosen as string,
}));
const TOTAL = QUESTIONS.length;
const SCORE = '27 / 36 · 75%';

/** Signs the teacher in and publishes the live exam with the default settings: shuffling on. */
async function publishThroughApi(
  request: APIRequestContext,
  teacher: { email: string; password: string },
): Promise<{ code: string; livePath: string }> {
  resetSignInLimit();
  const signedIn = await request.post('/api/auth/signin', {
    headers: FROM_WEB,
    data: { email: teacher.email, password: teacher.password, keepSignedIn: false },
  });
  expect(signedIn.status(), await signedIn.text()).toBe(200);
  const { accessToken } = (await signedIn.json()) as { accessToken: string };
  const post = async <T>(path: string, data: unknown): Promise<T> => {
    const res = await request.post(path, {
      headers: { ...FROM_WEB, Authorization: `Bearer ${accessToken}` },
      data,
    });
    expect(res.status(), await res.text()).toBe(201);
    return (await res.json()) as T;
  };

  const exam = await post<{ id: string }>('/api/exams', { title: EXAM, timeLimitSec: 900 });
  for (const [index, { stem, options, correct }] of QUESTIONS.entries()) {
    await post(`/api/exams/${exam.id}/questions`, {
      type: 'mcq',
      stem,
      points: index + 1,
      options: options.map((text, at) => ({ id: `o${at + 1}`, text })),
      correct: { optionId: `o${options.indexOf(correct) + 1}` },
    });
  }
  // DEFAULT_DELIVERY in packages/shared/src/schemas/exam.ts (e2e doesn't depend on it).
  const { session } = await post<{ session: { id: string; joinCode: string } }>(
    `/api/exams/${exam.id}/publish`,
    {
      mode: 'live',
      timeLimitSec: 900,
      settings: {
        shuffleQuestions: true,
        shuffleOptions: true,
        allowLateJoin: true,
        monitoring: 'standard',
        strictAutoSubmitAfter: null,
      },
    },
  );
  return { code: session.joinCode, livePath: `/sessions/${session.id}/live` };
}

const stemHeading = (page: Page) => page.getByRole('heading', { level: 1 });
const saveStatus = (page: Page) => page.getByRole('status').filter({ hasText: /^Saved$|Saving…/ });

interface Shown {
  stem: string;
  options: string[];
}

/** The question on screen, once it is number `number`: its text and its options, top to bottom. */
async function shown(page: Page, number: number): Promise<Shown> {
  await expect(page.getByText(`Question ${number} of ${TOTAL}`, { exact: false })).toBeVisible();
  return {
    stem: await stemHeading(page).innerText(),
    // Each option is its letter, then its text.
    options: await page.locator('main label > span:last-child').allInnerTexts(),
  };
}

const questionOf = (stem: string): Question => {
  const question = QUESTIONS.find((candidate) => candidate.stem === stem);
  if (!question) throw new Error(`Not a question of the exam: ${stem}`);
  return question;
};

/** Answers every question in the order this phone shows them, and reports that order. */
async function answerAll(page: Page): Promise<Shown[]> {
  const order: Shown[] = [];
  for (let number = 1; number <= TOTAL; number++) {
    const current = await shown(page, number);
    order.push(current);
    const { chosen } = questionOf(current.stem);
    await choose(page, chosen);
    await expect(page.getByRole('radio', { name: chosen })).toBeChecked();
    await expect(button(page, `Question ${number}, answered`)).toBeVisible();
    if (number < TOTAL) await button(page, 'Next').click();
  }
  await expect(saveStatus(page)).toHaveText('Saved');
  return order;
}

/** Goes through the answered questions again: the order now, with each answer still chosen. */
async function reread(page: Page): Promise<Shown[]> {
  const order: Shown[] = [];
  for (let number = 1; number <= TOTAL; number++) {
    await button(page, `Question ${number}, answered`).click();
    const current = await shown(page, number);
    order.push(current);
    await expect(page.getByRole('radio', { name: questionOf(current.stem).chosen })).toBeChecked();
  }
  return order;
}

const optionsByStem = (order: Shown[]) =>
  Object.fromEntries(order.map(({ stem, options }) => [stem, options]));

test('two phones see different orders, a refresh keeps them, and the same answers score the same', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(!isPhoneProject(testInfo), 'WebKit 390 px only');
  // A teacher and two phones that answer eight questions each: slow on a busy machine.
  test.setTimeout(300_000);
  resetJoinLimit();

  const teacher = await createTeacher(page.request, TEACHER);
  const { code, livePath } = await publishThroughApi(page.request, teacher);
  await signIn(page, teacher);
  await page.goto(livePath);
  await expect(stemHeading(page)).toHaveText(EXAM);

  const first = await joinFromPhone(browser, code, STUDENTS[0]);
  const second = await joinFromPhone(browser, code, STUDENTS[1]);
  await expect(page.getByText('2 students joined')).toBeVisible();
  await button(page, 'Start exam').click();
  for (const phone of [first, second]) {
    await expect(phone).toHaveURL(new RegExp(`/exam/${code}$`));
    await shown(phone, 1);
    expect(phone.viewportSize()?.width).toBe(390);
    await expectNoSidewaysScroll(phone);
  }

  const firstOrder = await answerAll(first);
  const secondOrder = await answerAll(second);

  // The same questions and options on both phones, each in its own order.
  const stems = (order: Shown[]) => order.map(({ stem }) => stem);
  for (const order of [firstOrder, secondOrder]) {
    expect(stems(order).toSorted()).toEqual(QUESTIONS.map(({ stem }) => stem).toSorted());
    for (const { stem, options } of order) {
      expect(options.toSorted()).toEqual(questionOf(stem).options.toSorted());
    }
  }
  expect(stems(firstOrder)).not.toEqual(stems(secondOrder));
  expect(optionsByStem(firstOrder)).not.toEqual(optionsByStem(secondOrder));

  // A refresh changes nothing on the first phone: same order, same answers.
  await first.reload();
  expect(await reread(first)).toEqual(firstOrder);
  await expectNoSidewaysScroll(first);

  // The same answers, in different places on each phone, get the same score.
  for (const [index, phone] of [first, second].entries()) {
    await button(phone, 'Review and submit').click();
    const dialog = phone.getByRole('dialog', { name: 'Submit your exam?' });
    await expect(dialog).toContainText(`${TOTAL} of ${TOTAL} answered`);
    await dialog.getByRole('button', { name: 'Submit exam' }).click();
    await expect(phone).toHaveURL(new RegExp(`/exam/${code}/done$`));
    await expect(stemHeading(phone)).toHaveText(`Submitted. Well done, ${STUDENTS[index] ?? ''}!`);
    await expect(phone.getByText(SCORE, { exact: true })).toBeAttached();
    await expectNoSidewaysScroll(phone);
    await phone.context().close();
  }
});
