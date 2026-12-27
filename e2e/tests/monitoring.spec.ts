import { type BrowserContext, expect, type Page } from '@playwright/test';
import { createTeacher, signIn, WEB_URL } from './accounts';
import { expectNoA11yViolations } from './a11y';
import { button, choose } from './exams';
import { expectNoSidewaysScroll, isPhoneProject, WIDTHS } from './helpers';
import { resetJoinLimit } from './limits';
import { joinFromPhone, publishLiveExam } from './live';
import {
  answerCurrent,
  buildAndPublishScheduledExam,
  expectAnswered,
  join,
  publishScheduledExam,
  TEACHER,
} from './student';
import { test } from './test';

// Step 6.1: what each monitoring level does (docs/ARCHITECTURE.md, Monitoring; docs/SOCKET-EVENTS.md,
// integrity:event). Step 6.2: what the teacher sees of it on the live roster, in the submissions
// list and in the "Student details" pop-up (docs/design/DESIGN-NOTES.md 4.7, 4.8). Copy from
// apps/web/src/features/exam, live and submissions (messages.ts).
//
// Simulated, because Playwright can't make a headless page do it:
// - leaving the tab: a headless page always counts as on screen, so leaveTab() overrides
//   document.visibilityState and fires visibilitychange;
// - the Fullscreen API on the phone project: fakeFullscreen(). Chromium uses its own;
// - a browser without a Fullscreen API, like an iPhone: removeFullscreen() in Chromium. The phone
//   project's WebKit really has none;
// - blocked copy, paste and right-click: tryTo() sends the page the event. Chromium also gets
//   the real Ctrl+C and Ctrl+V.
// Esc is not simulated by a key: the page leaves full screen itself, which fires the same event.

const NOTICE = 'Monitored exam · tab changes are recorded';
const COPY_OFF = 'Copy and paste are turned off in this exam.';
const NO_FULLSCREEN =
  'This browser can’t show the exam in full screen. You can continue without it.';

/** Departures closer together than INTEGRITY_MERGE_MS (1 s) count as one. */
const APART_MS = 1_300;

/** A flag shows on the teacher's roster within this, after a quiet second. */
const FLAG_VISIBLE_MS = 1_000;
/** Longer than ROSTER_BATCH_MS (1 s) plus the roster's own query. */
const QUIET_MS = 1_500;
const FLAG_NOTE = 'Flags are signals, not proof.';

const notice = (page: Page) => page.getByText(NOTICE, { exact: true });
const footerNotice = (page: Page) =>
  page.getByRole('navigation', { name: 'Question navigator' }).getByText(NOTICE, { exact: true });
const timer = (page: Page) => page.getByRole('timer', { name: 'Time left' });
const saveStatus = (page: Page) => page.getByRole('status').filter({ hasText: /^Saved$|Saving…/ });
const answerBox = (page: Page) => page.getByRole('textbox', { name: 'Your answer' });
const copyToast = (page: Page) => page.locator('[data-sonner-toast]').filter({ hasText: COPY_OFF });
/** Before the page was ever in full screen, such as after a refresh. */
const firstOverlay = (page: Page) =>
  page.getByRole('dialog', { name: 'This exam runs in full screen' });
/** After leaving full screen. */
const returnOverlay = (page: Page) =>
  page.getByRole('dialog', { name: 'Return to full screen to continue' });

interface SentEvent {
  type: string;
  at: number;
  durationMs?: number;
}

/**
 * Everything the page sends on its sockets from now on: every client event's name, and the
 * integrity:event payloads. A Socket.IO event frame looks like 42/student,7["name",{…}].
 */
function watchSent(page: Page) {
  const names: string[] = [];
  const events: SentEvent[] = [];
  page.on('websocket', (socket) => {
    socket.on('framesent', ({ payload }) => {
      const json = /^42[^[]*(\[.*\])$/s.exec(String(payload))?.[1];
      if (!json) return;
      const [name, data] = JSON.parse(json) as [string, SentEvent];
      names.push(name);
      if (name === 'integrity:event') events.push(data);
    });
  });
  return {
    names,
    events,
    ofType: (type: string) => events.filter((event) => event.type === type),
  };
}

/** Counts the roster:update messages a teacher's page receives. Call before it opens. */
function watchRoster(page: Page) {
  const roster = { updates: 0, lastAt: 0 };
  page.on('websocket', (socket) => {
    socket.on('framereceived', ({ payload }) => {
      if (!String(payload).includes('"roster:update"')) return;
      roster.updates += 1;
      roster.lastAt = Date.now();
    });
  });
  return {
    updates: () => roster.updates,
    /** Until nothing has changed for QUIET_MS, counted from now at the earliest. */
    async quiet() {
      const from = Date.now();
      await expect
        .poll(() => Date.now() - Math.max(from, roster.lastAt), { intervals: [100] })
        .toBeGreaterThan(QUIET_MS);
    },
  };
}

/** Notes when the text first shows in a table row holding `name`: epoch ms, 0 until then. */
const watchRowFor = (page: Page, name: string, text: string) =>
  page.evaluateHandle(
    ([rowName, wanted]) => {
      const seen = { at: 0 };
      const look = () => {
        const isShown = [...document.querySelectorAll('tr')].some(
          ({ textContent }) => textContent.includes(rowName) && textContent.includes(wanted),
        );
        if (!isShown) return;
        seen.at = Date.now();
        observer.disconnect();
      };
      const observer = new MutationObserver(look);
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      look();
      return seen;
    },
    [name, text] as const,
  );

/** No horizontal scroll at any width of CLAUDE.md; puts the page's own size back. */
async function fitsEveryWidth(page: Page) {
  await expectNoSidewaysScroll(page);
  const viewport = page.viewportSize();
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    await expectNoSidewaysScroll(page);
  }
  if (viewport) await page.setViewportSize(viewport);
}

const submissionsPathOf = (livePath: string) => livePath.replace(/\/live$/, '/submissions');
const submissionsFilter = (page: Page, name: string | RegExp) =>
  page.getByRole('tablist', { name: 'Filter students' }).getByRole('tab', { name, exact: true });
const submissionsRow = (page: Page, name: string) =>
  page
    .getByRole('table', { name: 'Students', exact: true })
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name, exact: true }) });

/** Simulated: the student switches to another tab or app. */
async function leaveTab(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

/** Simulated: and comes back. */
async function returnToTab(page: Page) {
  await page.evaluate(() => {
    // The browser's own value again.
    Reflect.deleteProperty(document, 'visibilityState');
    document.dispatchEvent(new Event('visibilitychange'));
    if (!document.hasFocus()) window.dispatchEvent(new Event('focus'));
  });
}

/** Simulated: sends the event to what has the focus. Answers whether the page let it through. */
const tryTo = (page: Page, type: 'copy' | 'paste' | 'contextmenu') =>
  page.evaluate(
    (name) =>
      (document.activeElement ?? document.body).dispatchEvent(
        new Event(name, { bubbles: true, cancelable: true }),
      ),
    type,
  );

/** Goes on to the fill-in question, wherever the shuffle put it. */
async function openFillIn(page: Page) {
  while (!(await answerBox(page).isVisible())) await button(page, 'Next').click();
}

/** Real keys: copies the whole answer and pastes it at its end. */
async function copyAndPasteAnswer(page: Page) {
  await answerBox(page).press('ControlOrMeta+a');
  await answerBox(page).press('ControlOrMeta+c');
  await answerBox(page).press('End');
  await answerBox(page).press('ControlOrMeta+v');
}

/**
 * Simulated: a Fullscreen API that always agrees, in every page of the context. On <html> and the
 * document themselves: WebKit takes the standard names off the shared prototypes of its emulated
 * phones, also when a script has put them there.
 */
async function fakeFullscreen(context: BrowserContext) {
  await context.addInitScript(() => {
    let element: Element | null = null;
    const change = (next: Element | null) => {
      element = next;
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    };
    Object.defineProperty(HTMLHtmlElement.prototype, 'requestFullscreen', {
      configurable: true,
      value(this: HTMLElement) {
        return change(this);
      },
    });
    Object.defineProperties(document, {
      exitFullscreen: { configurable: true, value: () => change(null) },
      fullscreenEnabled: { configurable: true, get: () => true },
      fullscreenElement: { configurable: true, get: () => element },
    });
  });
}

/** Simulated in Chromium: a browser that has no Fullscreen API, like an iPhone. */
async function removeFullscreen(context: BrowserContext) {
  await context.addInitScript(() => {
    for (const prototype of [Element.prototype, HTMLElement.prototype]) {
      for (const name of ['requestFullscreen', 'webkitRequestFullscreen']) {
        Reflect.deleteProperty(prototype, name);
      }
    }
  });
}

const isFullscreen = (page: Page) => page.evaluate(() => document.fullscreenElement !== null);
const leaveFullscreen = (page: Page) => page.evaluate(() => document.exitFullscreen());

// Lookups and joins share 10 a minute per IP, and every test runs from this computer.
test.beforeEach(() => resetJoinLimit());

test('Off: no notice, nothing is sent and copy works', async ({ page, browser }, testInfo) => {
  test.setTimeout(300_000);
  const code = await publishScheduledExam(browser, 15, { level: 'Off' });
  const sent = watchSent(page);
  await join(page, code, 'Mamadou Diallo');
  await expect(button(page, 'Start exam')).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
  await button(page, 'Start exam').click();
  await expect(timer(page)).toBeVisible();
  await expect(notice(page)).toHaveCount(0);

  await openFillIn(page);
  await answerBox(page).fill('log n');
  for (const type of ['copy', 'paste', 'contextmenu'] as const) {
    expect(await tryTo(page, type), type).toBe(true);
  }
  if (!isPhoneProject(testInfo)) {
    await copyAndPasteAnswer(page);
    await expect(answerBox(page)).toHaveValue('log nlog n');
  }

  await leaveTab(page);
  await page.waitForTimeout(APART_MS);
  await returnToTab(page);
  // Longer than the slowest event would take (a lost focus counts after 2 s).
  await page.waitForTimeout(2_500);
  await expect(saveStatus(page)).toHaveText('Saved');
  await expect(copyToast(page)).toHaveCount(0);
  // The answers did go over the sockets being watched.
  expect(sent.names).toContain('answer:save');
  expect(sent.events).toEqual([]);
});

test('Standard: the notice, a flag on the teacher’s roster within a second, and the timeline', async ({
  page,
  browser,
}, testInfo) => {
  // Publishing, a second browser and axe: slow on a busy machine.
  test.setTimeout(300_000);
  const name = 'Aminata Kane';
  // Standard is the publish form's own choice.
  const exam = await publishLiveExam(browser, 'Ibrahima Diallo', 'Monitored graphs quiz');
  await signIn(page, exam.teacher);
  const roster = watchRoster(page);
  await page.goto(exam.livePath);

  // A 390 px phone in both projects. Told before the exam starts, and during it.
  const student = await joinFromPhone(browser, exam.code, name);
  const sent = watchSent(student);
  expect(student.viewportSize()?.width).toBe(390);
  await expect(notice(student)).toBeVisible();
  await expectNoSidewaysScroll(student);
  await expectNoA11yViolations(student, { label: 'student lobby, monitored' });

  await expect(page.getByRole('table', { name: 'Joined so far' })).toContainText(name);
  // Nobody can be flagged yet.
  await expect(page.getByText(FLAG_NOTE, { exact: true })).toHaveCount(0);
  await button(page, 'Start exam').click();
  await expect(timer(student)).toBeVisible();
  await expect(footerNotice(student)).toBeVisible();
  await expectNoSidewaysScroll(student);
  // Full screen is for Strict only.
  await expect(student.getByRole('dialog')).toHaveCount(0);

  const row = page.getByRole('table', { name: 'Students', exact: true }).getByRole('row', { name });
  await expect(row).toContainText('None');
  await expect(page.getByText(FLAG_NOTE, { exact: true })).toBeVisible();
  const stem = await student.getByRole('heading', { level: 1 }).innerText();
  await choose(student, stem.includes('no cycles') ? 'Tree' : 'True');
  await expect(saveStatus(student)).toHaveText('Saved');

  // The teacher hears of it while the student is still away, within a second of the student
  // leaving (`at`; one computer, so one clock). After a quiet second: the roster is sent at most
  // once a second (docs/SOCKET-EVENTS.md, Roster and presence).
  await roster.quiet();
  const flagSeen = await watchRowFor(page, name, 'Left the tab');
  await leaveTab(student);
  await expect.poll(() => flagSeen.evaluate(({ at }) => at)).toBeGreaterThan(0);
  await expect.poll(() => sent.ofType('tab_hidden').length).toBe(1);
  const latencyMs =
    (await flagSeen.evaluate(({ at }) => at)) - (sent.ofType('tab_hidden')[0]?.at ?? 0);
  testInfo.annotations.push({ type: 'flag latency', description: `${latencyMs} ms` });
  expect(latencyMs, 'ms from leaving the tab to the badge').toBeLessThanOrEqual(FLAG_VISIBLE_MS);
  await expect(row.getByText('Left the tab')).toBeVisible();
  await expect(page.getByText('1 still working · 1 flagged')).toBeVisible();
  await fitsEveryWidth(page);
  await expectNoA11yViolations(page, { label: 'live roster with a flag' });
  await student.waitForTimeout(APART_MS);
  // Back: the same event again, now with how long it took.
  await returnToTab(student);
  await expect.poll(() => sent.ofType('tab_hidden').length).toBe(2);
  const [left, back] = sent.ofType('tab_hidden');
  expect(back?.at).toBe(left?.at);
  expect(left?.durationMs).toBeUndefined();
  expect(back?.durationMs).toBeGreaterThanOrEqual(APART_MS - 100);

  // Paste is blocked, and the student is told why.
  const pastes = 3;
  let updates = 0;
  for (let count = 1; count <= pastes; count += 1) {
    if (count > 1) await student.waitForTimeout(APART_MS);
    await roster.quiet();
    updates = roster.updates();
    expect(await tryTo(student, 'paste')).toBe(false);
    await expect.poll(() => sent.ofType('paste_blocked').length).toBe(count);
  }
  await expect(copyToast(student)).toBeVisible();
  await expectNoSidewaysScroll(student);
  // The last paste reached the roster, where it is neither a flag nor the badge.
  await expect.poll(roster.updates).toBeGreaterThan(updates);
  await expect(row.getByText('Left the tab')).toBeVisible();
  await expect(row).not.toContainText('Tried to paste');
  await expect(page.getByText('1 still working · 1 flagged')).toBeVisible();

  // The submissions list, while the exam runs.
  await page.goto(submissionsPathOf(exam.livePath));
  const listed = submissionsRow(page, name);
  await expect(listed).toContainText('1 flag');
  await expect(page.getByText(FLAG_NOTE, { exact: true })).toBeVisible();
  await submissionsFilter(page, 'Flagged (1)').click();
  await expect(listed).toContainText('1 flag');
  await fitsEveryWidth(page);
  await expectNoA11yViolations(page, { label: 'submissions with a flag' });
  await submissionsFilter(page, 'No flags').click();
  await expect(listed).toHaveCount(0);
  await expect(page.getByText('No students match these filters.')).toBeVisible();
  await submissionsFilter(page, 'Flagged (1)').click();

  // The pop-up's timeline: the flag with its duration, then the pastes on one line.
  await page.getByRole('button', { name, exact: true }).click();
  const details = page.getByRole('dialog', { name: 'Student details' });
  await expect(details.getByRole('heading', { name: 'Monitoring flags (1)' })).toBeVisible();
  const entries = details.getByRole('listitem');
  await expect(entries).toHaveCount(2);
  await expect(entries.nth(0)).toContainText('Left the exam tab');
  await expect(entries.nth(0)).toContainText(/\d{2}:\d{2} · \d+ s/);
  await expect(entries.nth(0).getByRole('img', { name: 'Flag' })).toBeVisible();
  await expect(entries.nth(1)).toContainText(`Tried to paste · ${pastes} times`);
  await expect(entries.nth(1).getByRole('img', { name: 'Flag' })).toHaveCount(0);
  await expect(
    details.getByText('Flags are signals, not proof. Review them before taking action.', {
      exact: true,
    }),
  ).toBeVisible();
  await fitsEveryWidth(page);
  await expectNoA11yViolations(page, { label: 'monitoring timeline', include: '[role="dialog"]' });

  await student.context().close();
});

test.describe('Strict, submitted at the second violation', () => {
  let code: string;
  let teacher: Awaited<ReturnType<typeof createTeacher>>;
  let livePath: string;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    const context = await browser.newContext({ baseURL: WEB_URL });
    const page = await context.newPage();
    teacher = await createTeacher(context.request, TEACHER);
    await signIn(page, teacher);
    code = await buildAndPublishScheduledExam(page, 15, undefined, {
      level: 'Strict',
      submitAfter: 2,
    });
    await page.goto('/sessions');
    const link = page.getByRole('link', { name: 'Open live view' }).first();
    livePath = (await link.getAttribute('href')) ?? '';
    expect(livePath).toMatch(/^\/sessions\/[^/]+\/live$/);
    await context.close();
  });

  test('the exam waits for full screen, and leaving twice submits it', async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    if (isPhoneProject(testInfo)) await fakeFullscreen(page.context());
    const sent = watchSent(page);
    await join(page, code, 'Awa Sarr');
    await expect(notice(page)).toBeVisible();

    // Start goes full screen in the same click: no overlay.
    await button(page, 'Start exam').click();
    await expect(timer(page)).toBeVisible();
    await expect.poll(() => isFullscreen(page)).toBe(true);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(footerNotice(page)).toBeVisible();
    await answerCurrent(page);
    await expect(saveStatus(page)).toHaveText('Saved');

    // First violation: out of full screen. The exam can't be reached, by mouse or keyboard.
    await leaveFullscreen(page);
    const overlay = returnOverlay(page);
    await expect(overlay).toBeVisible();
    await expect(overlay).toBeFocused();
    await expect(overlay).toContainText('Your timer is still running.');
    const stem = page.locator('h1');
    const before = await stem.innerText();
    // Playwright's role lookups don't leave out what is inert, so the page itself is asked. No
    // real click: on a phone the overlay's own button can be right over Next.
    const isBehind = await button(page, 'Next').evaluate((next) => {
      const { x, y, width, height } = next.getBoundingClientRect();
      const onTop = document.elementFromPoint(x + width / 2, y + height / 2);
      return next.closest('[inert]') !== null && !next.contains(onTop);
    });
    expect(isBehind).toBe(true);
    await page.keyboard.press('n');
    await expect(stem).toHaveText(before);
    await expect.poll(() => sent.ofType('fullscreen_exit').length).toBe(1);

    if (isPhoneProject(testInfo)) expect(page.viewportSize()?.width).toBe(390);
    await expectNoSidewaysScroll(page);
    const viewport = page.viewportSize();
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await expectNoA11yViolations(page, { label: `full-screen overlay, ${colorScheme}` });
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        await expect(overlay).toBeVisible();
        await expectNoSidewaysScroll(page);
      }
    }
    if (viewport) await page.setViewportSize(viewport);

    // Back in full screen, the exam goes on where it was.
    await button(page, 'Return to full screen').click();
    await expect(overlay).toBeHidden();
    expect(await isFullscreen(page)).toBe(true);
    await expect(stem).toHaveText(before);
    await expectAnswered(page);

    // Second violation: submitted while the student is still away.
    await page.waitForTimeout(APART_MS);
    await leaveTab(page);
    await expect(page).toHaveURL(new RegExp(`/exam/${code}/done$`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your exam was submitted');
    await expect(
      page.getByText('It was submitted automatically because you left the exam too many times.'),
    ).toBeVisible();
    await expect(page.getByText(/Well done/)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'YOUR SCORE' })).toBeVisible();
    // The result page isn't in full screen.
    expect(await isFullscreen(page)).toBe(false);
    await expectNoSidewaysScroll(page);
    expect(sent.ofType('tab_hidden')).toHaveLength(1);
  });

  test('a second tab closes the first', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    if (isPhoneProject(testInfo)) await fakeFullscreen(page.context());
    await join(page, code, 'Cheikh Fall');
    await button(page, 'Start exam').click();
    await expect(timer(page)).toBeVisible();
    await answerCurrent(page);
    await expect(saveStatus(page)).toHaveText('Saved');

    // The same browser: the participant cookie lets the new tab in.
    const second = await page.context().newPage();
    await second.goto(`/exam/${code}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('This tab is closed');
    await expect(
      page.getByText('You continued on another device. This tab is closed.'),
    ).toBeVisible();
    await expectNoSidewaysScroll(page);

    // The new tab had no Start click, so it asks for full screen first. Then the exam goes on.
    await expect(firstOverlay(second)).toBeVisible();
    await expectNoSidewaysScroll(second);
    await expectNoA11yViolations(second, { label: 'full-screen overlay, first time' });
    await button(second, 'Go full screen').click();
    await expect(firstOverlay(second)).toBeHidden();
    await expect(timer(second)).toBeVisible();
    await expectAnswered(second);
    await expect(second.getByRole('heading', { name: 'This tab is closed' })).toHaveCount(0);
  });

  test('a browser without full screen can still take the exam', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    await removeFullscreen(page.context());
    const sent = watchSent(page);
    await join(page, code, 'Khady Sow');
    await button(page, 'Start exam').click();
    await expect(timer(page)).toBeVisible();

    const explained = page.getByRole('status').filter({ hasText: NO_FULLSCREEN });
    await expect(explained).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(() => sent.ofType('fullscreen_unsupported').length).toBe(1);
    await expect(footerNotice(page)).toBeVisible();
    if (isPhoneProject(testInfo)) expect(page.viewportSize()?.width).toBe(390);
    await expectNoSidewaysScroll(page);
    await expectNoA11yViolations(page, { label: 'exam without full screen' });

    // The exam works, with copy and paste off in the answer box too.
    await openFillIn(page);
    await answerCurrent(page);
    await expect(saveStatus(page)).toHaveText('Saved');
    for (const type of ['copy', 'paste', 'contextmenu'] as const) {
      expect(await tryTo(page, type), type).toBe(false);
    }
    if (!isPhoneProject(testInfo)) await copyAndPasteAnswer(page);
    await expect(copyToast(page)).toBeVisible();
    await expect(answerBox(page)).toHaveValue('log n');

    // Neither that nor the missing full screen is a violation: a refresh finds the exam going on.
    await page.reload();
    await expect(explained).toBeVisible();
    await openFillIn(page);
    await expectAnswered(page);
    expect(sent.ofType('fullscreen_unsupported')).toHaveLength(1);

    // The teacher sees it, but not as a flag, whatever was blocked since.
    const context = await browser.newContext({ baseURL: WEB_URL });
    const view = await context.newPage();
    await signIn(view, teacher);
    await view.goto(livePath);
    const row = view
      .getByRole('table', { name: 'Joined so far' })
      .getByRole('row', { name: 'Khady Sow' });
    await expect(row).toContainText('No full screen');
    await fitsEveryWidth(view);
    await expectNoA11yViolations(view, { label: 'live roster without full screen' });
    await view.goto(submissionsPathOf(livePath));
    const listed = submissionsRow(view, 'Khady Sow');
    await submissionsFilter(view, 'No flags').click();
    await expect(listed).toContainText('No full screen');
    await fitsEveryWidth(view);
    await expectNoA11yViolations(view, { label: 'submissions without full screen' });
    await submissionsFilter(view, /^Flagged \(\d+\)$/).click();
    await expect(listed).toHaveCount(0);
    await context.close();
  });
});
