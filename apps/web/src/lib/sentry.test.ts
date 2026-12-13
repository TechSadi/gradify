import { SENTRY_DATA_COLLECTION } from '@gradify/shared';
import * as Sentry from '@sentry/browser';
import type { ErrorEvent } from '@sentry/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/browser', () => ({ init: vi.fn(), captureException: vi.fn() }));

const DSN = 'https://public@o1.ingest.us.sentry.io/2';

// A fresh module each time: it remembers whether Sentry was started.
const load = async () => {
  vi.resetModules();
  return import('./sentry');
};

afterEach(() => vi.clearAllMocks());

describe('initSentry', () => {
  it('does nothing without a DSN, and reports nothing afterwards', async () => {
    const { initSentry, reportError } = await load();

    expect(await initSentry(undefined)).toBe(false);
    reportError(new Error('x'));

    expect(Sentry.init).not.toHaveBeenCalled();
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('starts Sentry without personal data or traces when a DSN is set', async () => {
    const { initSentry, scrubEvent, scrubBreadcrumb } = await load();

    expect(await initSentry(DSN)).toBe(true);

    const options = vi.mocked(Sentry.init).mock.calls[0]?.[0];
    expect(options).toMatchObject({
      dsn: DSN,
      dataCollection: SENTRY_DATA_COLLECTION,
      beforeSend: scrubEvent,
      beforeBreadcrumb: scrubBreadcrumb,
    });
    expect(options?.tracesSampleRate).toBeUndefined();
  });

  it('reports errors once started', async () => {
    const { initSentry, reportError } = await load();
    await initSentry(DSN);
    const error = new Error('boom');

    reportError(error);

    expect(Sentry.captureException).toHaveBeenCalledWith(error);
  });
});

describe('scrubbing', () => {
  // Reset links carry their token in the fragment; other pages may have one in the query.
  const event = (): ErrorEvent => ({
    type: undefined,
    request: {
      url: 'https://app.test/reset-password?next=/x#token=hunter2',
      headers: { 'User-Agent': 'x', Referer: 'https://app.test/?token=hunter2' },
      cookies: { gr_si: '1' },
      query_string: 'token=hunter2',
    },
    user: { id: 'u1', email: 'ada@example.com', ip_address: '1.2.3.4' },
    breadcrumbs: [
      {
        category: 'navigation',
        data: { from: '/signin?next=/a', to: '/reset-password#token=hunter2' },
      },
      { category: 'fetch', data: { url: '/api/x?token=hunter2', method: 'GET' } },
    ],
  });

  it('keeps only the page address, without query string or fragment', async () => {
    const { scrubEvent } = await load();

    expect(scrubEvent(event()).request).toEqual({ url: 'https://app.test/reset-password' });
  });

  it('sends no user details', async () => {
    const { scrubEvent } = await load();

    expect(scrubEvent(event()).user).toBeUndefined();
  });

  it('strips query strings and fragments from breadcrumbs', async () => {
    const { scrubEvent } = await load();

    expect(scrubEvent(event()).breadcrumbs).toEqual([
      { category: 'navigation', data: { from: '/signin', to: '/reset-password' } },
      { category: 'fetch', data: { url: '/api/x', method: 'GET' } },
    ]);
  });

  it('leaves no secret anywhere in the event', async () => {
    const { scrubEvent } = await load();

    expect(JSON.stringify(scrubEvent(event()))).not.toMatch(/hunter2|1\.2\.3\.4|ada@example/);
  });
});
