import { createHash } from 'node:crypto';
import { test as base } from '@playwright/test';

/**
 * Each test (and each retry) is a visitor with its own IP address. The API allows 300 requests a
 * minute per IP and counts them in memory (docs/SECURITY.md), so tests can't reset it; from one
 * shared address, parallel tests with several devices use it up and get 429. Next.js passes the
 * header on, and the API reads it as it does behind the real proxy (TRUST_PROXY_HOPS).
 * Playwright also applies it to `request` and to every context made with browser.newContext().
 */
export const test = base.extend({
  extraHTTPHeaders: async ({ extraHTTPHeaders }, use, testInfo) => {
    await use({
      ...extraHTTPHeaders,
      'X-Forwarded-For': visitorAddress(`${testInfo.testId}:${testInfo.retry}`),
    });
  },
});

/** An address in 10.0.0.0/8, the same for the same key. */
function visitorAddress(key: string): string {
  const [a, b, c] = createHash('sha256').update(key).digest();
  return `10.${a}.${b}.${c}`;
}
