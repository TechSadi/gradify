import { SENTRY_DATA_COLLECTION } from '@gradify/shared';
import type { ExhaustiveDataCollection } from '@sentry/core';
import type { Breadcrumb, BrowserOptions, ErrorEvent } from '@sentry/browser';

/**
 * Error reports from the browser (docs/ARCHITECTURE.md, Web client). Off without
 * NEXT_PUBLIC_SENTRY_DSN, and then the SDK is never downloaded. Uncaught errors only; no user
 * details; addresses lose their query string and fragment, where reset tokens travel.
 */

// Fails to compile when a Sentry update adds a category nobody has decided on.
const DATA_COLLECTION: ExhaustiveDataCollection = SENTRY_DATA_COLLECTION;

type SentryModule = typeof import('@sentry/browser');

let sentry: SentryModule | null = null;

export async function initSentry(dsn: string | undefined): Promise<boolean> {
  if (!dsn) return false;
  const sdk = await import('@sentry/browser');
  const options: BrowserOptions = {
    dsn,
    dataCollection: DATA_COLLECTION,
    // Errors only: no traces, so tracesSampleRate stays unset.
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  };
  sdk.init(options);
  sentry = sdk;
  return true;
}

/** For errors that never reach the global handlers, such as those a route error boundary catches. */
export function reportError(error: unknown): void {
  sentry?.captureException(error);
}

export function scrubEvent(event: ErrorEvent): ErrorEvent {
  // No user details at all: teachers are identified by nothing, students have no account.
  const { request, user: _user, breadcrumbs, ...rest } = event;
  return {
    ...rest,
    ...(request && { request: { url: stripQueryAndFragment(request.url ?? '') } }),
    ...(breadcrumbs && { breadcrumbs: breadcrumbs.map(scrubBreadcrumb) }),
  };
}

export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  if (!breadcrumb.data) return breadcrumb;
  const data = { ...breadcrumb.data };
  for (const key of ['url', 'from', 'to']) {
    if (typeof data[key] === 'string') data[key] = stripQueryAndFragment(data[key]);
  }
  return { ...breadcrumb, data };
}

function stripQueryAndFragment(url: string): string {
  return url.split(/[?#]/, 1)[0] ?? '';
}
