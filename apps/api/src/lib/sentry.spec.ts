import { SENTRY_DATA_COLLECTION } from '@gradify/shared';
import * as Sentry from '@sentry/nestjs';
import type { ErrorEvent } from '@sentry/nestjs';
import { initSentry, reportError, scrubBreadcrumb, scrubEvent, sentryOptions } from './sentry';

jest.mock('@sentry/nestjs', () => ({
  init: jest.fn(),
  captureException: jest.fn(),
  withScope: jest.fn((callback: (scope: unknown) => void) =>
    callback({ setUser: jest.fn(), setTag: jest.fn() }),
  ),
  flush: jest.fn().mockResolvedValue(true),
}));

const ENV = { NODE_ENV: 'production', RENDER_GIT_COMMIT: 'abc123' } as const;
const DSN = 'https://public@o1.ingest.us.sentry.io/2';

afterEach(() => jest.clearAllMocks());

describe('sentryOptions', () => {
  it('is off when SENTRY_DSN is unset', () => {
    expect(sentryOptions({ ...ENV, SENTRY_DSN: undefined })).toBeNull();
  });

  it('never sends personal data and records no traces', () => {
    const options = sentryOptions({ ...ENV, SENTRY_DSN: DSN });

    expect(options).toMatchObject({
      dsn: DSN,
      // Sentry 11's form of sendDefaultPii: false.
      dataCollection: SENTRY_DATA_COLLECTION,
      environment: 'production',
      release: 'abc123',
    });
    expect(options?.tracesSampleRate).toBeUndefined();
    expect(options?.beforeSend).toBe(scrubEvent);
    expect(options?.beforeBreadcrumb).toBe(scrubBreadcrumb);
  });
});

describe('initSentry', () => {
  it('does nothing without a DSN, and reports nothing afterwards', () => {
    expect(initSentry({ ...ENV, SENTRY_DSN: undefined })).toBe(false);
    reportError(new Error('x'));

    expect(Sentry.init).not.toHaveBeenCalled();
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('starts Sentry when a DSN is set', () => {
    expect(initSentry({ ...ENV, SENTRY_DSN: DSN })).toBe(true);

    expect(Sentry.init).toHaveBeenCalledWith(expect.objectContaining({ dsn: DSN }));
  });
});

describe('reportError', () => {
  it('sends the error with the user id and route only', () => {
    initSentry({ ...ENV, SENTRY_DSN: DSN });
    const scope = { setUser: jest.fn(), setTag: jest.fn() };
    jest
      .mocked(Sentry.withScope)
      .mockImplementationOnce(((callback: (s: unknown) => unknown) =>
        callback(scope)) as typeof Sentry.withScope);
    const error = new Error('boom');

    reportError(error, { method: 'POST', route: '/api/exams/:examId', userId: 'u1' });

    expect(scope.setUser).toHaveBeenCalledWith({ id: 'u1' });
    expect(scope.setTag).toHaveBeenCalledWith('method', 'POST');
    expect(scope.setTag).toHaveBeenCalledWith('route', '/api/exams/:examId');
    expect(Sentry.captureException).toHaveBeenCalledWith(error);
  });
});

describe('scrubEvent', () => {
  // The same request the log redaction test sends: a password and a cookie.
  const event = (): ErrorEvent => ({
    type: undefined,
    tags: { route: '/api/auth/signin', method: 'POST' },
    request: {
      method: 'POST',
      url: 'https://api.test/api/auth/signin?token=hunter2#token=hunter2',
      query_string: 'token=hunter2',
      headers: { cookie: 'gr_refresh=hunter2', authorization: 'Bearer hunter2' },
      cookies: { gr_refresh: 'hunter2' },
      data: { email: 'ada@example.com', password: 'hunter2' },
      env: { REMOTE_ADDR: '1.2.3.4' },
    },
    user: { id: 'u1', email: 'ada@example.com', ip_address: '1.2.3.4', username: 'Ada' },
    extra: { body: { password: 'hunter2', nested: { token: 'hunter2' } }, safe: 'kept' },
    contexts: { auth: { refreshToken: 'hunter2' } },
    breadcrumbs: [
      { category: 'http', data: { url: 'https://accounts.google.com/x?code=hunter2#s' } },
    ],
  });

  it('keeps only the method and the route template of the request', () => {
    expect(scrubEvent(event()).request).toEqual({ method: 'POST', url: '/api/auth/signin' });
  });

  it('falls back to the path without query string or fragment', () => {
    const noRoute = { ...event(), tags: {} };

    expect(scrubEvent(noRoute).request).toEqual({
      method: 'POST',
      url: 'https://api.test/api/auth/signin',
    });
  });

  it('keeps only the user id', () => {
    expect(scrubEvent(event()).user).toEqual({ id: 'u1' });
  });

  it('redacts secret fields in extra and contexts at any depth', () => {
    const scrubbed = scrubEvent(event());

    expect(scrubbed.extra).toEqual({
      body: { password: '[redacted]', nested: { token: '[redacted]' } },
      safe: 'kept',
    });
    expect(scrubbed.contexts).toEqual({ auth: { refreshToken: '[redacted]' } });
  });

  it('leaves no secret anywhere in the event', () => {
    expect(JSON.stringify(scrubEvent(event()))).not.toMatch(/hunter2|1\.2\.3\.4|ada@example/);
  });
});

describe('scrubBreadcrumb', () => {
  it('strips query strings and fragments from URLs', () => {
    expect(
      scrubBreadcrumb({
        category: 'http',
        data: { url: 'https://accounts.google.com/token?code=hunter2#state=x', method: 'POST' },
      }),
    ).toEqual({
      category: 'http',
      data: { url: 'https://accounts.google.com/token', method: 'POST' },
    });
  });

  it('redacts secret fields in breadcrumb data', () => {
    expect(scrubBreadcrumb({ data: { password: 'hunter2' } }).data).toEqual({
      password: '[redacted]',
    });
  });
});
