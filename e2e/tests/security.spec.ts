import { expect, type Page } from '@playwright/test';
import { signIn } from './accounts';
import { test } from './test';

// Step 1.8: the enforced CSP and the other headers (docs/SECURITY.md, Transport, headers and
// browser hardening). Runs in Chromium and in WebKit at 390 px.

const WEB_HEADERS = {
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), fullscreen=(self)',
  'cross-origin-opener-policy': 'same-origin',
};
const API_CSP = "default-src 'none';base-uri 'none';form-action 'none';frame-ancestors 'none'";

const SIGNED_OUT_PAGES = [
  '/',
  '/signin',
  '/signup',
  '/forgot-password',
  '/reset-password',
  '/privacy',
  '/terms',
  '/join',
];
const SIGNED_IN_PAGES = ['/dashboard', '/settings'];

/** Records every CSP violation the browser reports, from the first script on. */
async function watchViolations(page: Page): Promise<() => Promise<string[]>> {
  const fromConsole: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (/Content Security Policy|Refused to/i.test(text)) fromConsole.push(text);
  });
  await page.addInitScript(() => {
    const list: string[] = [];
    Object.defineProperty(window, '__cspViolations', { value: list });
    document.addEventListener('securitypolicyviolation', (event) => {
      list.push(`${event.effectiveDirective} blocked ${event.blockedURI || 'inline'}`);
    });
  });
  return async () => [
    ...fromConsole,
    ...(await page.evaluate(
      () => (window as unknown as { __cspViolations: string[] }).__cspViolations,
    )),
  ];
}

async function openAndSettle(page: Page, path: string) {
  const response = await page.goto(path);
  expect(response?.status(), path).toBe(200);
  // Every page has a heading once React has rendered it.
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  // Let late scripts, styles and fonts load too.
  await page.waitForLoadState('load');
}

test('pages send the enforced CSP and the other security headers', async ({ page }) => {
  const response = await page.goto('/');
  const headers = response?.headers() ?? {};

  expect(headers).toMatchObject(WEB_HEADERS);
  expect(headers['content-security-policy']).toContain("default-src 'self'");
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers).not.toHaveProperty('content-security-policy-report-only');
  expect(headers).not.toHaveProperty('x-powered-by');
});

test('the API sends only its own headers through the /api rewrite', async ({ request }) => {
  const res = await request.get('/api/health');

  expect(res.headers()['content-security-policy']).toBe(API_CSP);
  expect(res.headers()['x-frame-options']).toBe('DENY');
});

test('signed-out pages break no CSP rule', async ({ page }) => {
  const violations = await watchViolations(page);

  for (const path of SIGNED_OUT_PAGES) {
    await openAndSettle(page, path);
    expect(await violations(), path).toEqual([]);
  }
});

test('teacher pages break no CSP rule', async ({ page }) => {
  const violations = await watchViolations(page);
  await signIn(page);

  for (const path of SIGNED_IN_PAGES) {
    await openAndSettle(page, path);
    expect(await violations(), path).toEqual([]);
  }
});
