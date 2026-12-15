import { SENTRY_DATA_COLLECTION } from '@gradify/shared';
import type { ExhaustiveDataCollection } from '@sentry/core';
import * as Sentry from '@sentry/nestjs';
import type { Breadcrumb, ErrorEvent, NodeOptions } from '@sentry/nestjs';
import type { Env } from '../config/env';
import { redactDeep, stripQueryAndFragment } from './redaction';

/**
 * Error reports (docs/ARCHITECTURE.md, Operations). Off without SENTRY_DSN. Events keep the
 * method, the route template and the user or participant id; nothing else about the request.
 */

type SentryEnv = Pick<Env, 'SENTRY_DSN' | 'NODE_ENV' | 'RENDER_GIT_COMMIT'>;

const FLUSH_TIMEOUT_MS = 2_000;
// Fails to compile when a Sentry update adds a category nobody has decided on.
const DATA_COLLECTION: ExhaustiveDataCollection = SENTRY_DATA_COLLECTION;

let enabled = false;

export function sentryOptions(env: SentryEnv): NodeOptions | null {
  if (!env.SENTRY_DSN) return null;
  return {
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    release: env.RENDER_GIT_COMMIT,
    // Sentry 11's replacement for sendDefaultPii: false. Every category is off.
    dataCollection: DATA_COLLECTION,
    // Errors only: no traces, so tracesSampleRate stays unset.
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  };
}

/** Call once, before Nest starts. Returns whether Sentry is on. */
export function initSentry(env: SentryEnv): boolean {
  const options = sentryOptions(env);
  enabled = options !== null;
  if (options) Sentry.init(options);
  return enabled;
}

export interface ErrorContext {
  method?: string | undefined;
  /** The route template, such as /api/exams/:examId, never the real path. */
  route?: string | undefined;
  /** A teacher id or `participant:<id>`; never a name or an email. */
  userId?: string | undefined;
}

export function reportError(error: unknown, context: ErrorContext = {}): void {
  if (!enabled) return;
  Sentry.withScope((scope) => {
    if (context.userId) scope.setUser({ id: context.userId });
    if (context.method) scope.setTag('method', context.method);
    if (context.route) scope.setTag('route', context.route);
    Sentry.captureException(error);
  });
}

/** Waits up to 2 s for queued reports; used before the process exits. */
export async function flushSentry(): Promise<void> {
  if (enabled) await Sentry.flush(FLUSH_TIMEOUT_MS);
}

export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const route = event.tags?.['route'];
  const { request, user, extra, contexts, breadcrumbs, ...rest } = event;
  return {
    ...rest,
    ...(request && {
      request: {
        ...(request.method !== undefined && { method: request.method }),
        url: typeof route === 'string' ? route : stripQueryAndFragment(request.url ?? ''),
      },
    }),
    ...(user?.id !== undefined && { user: { id: user.id } }),
    ...(extra && { extra: redactDeep(extra) }),
    ...(contexts && { contexts: redactDeep(contexts) }),
    ...(breadcrumbs && { breadcrumbs: breadcrumbs.map(scrubBreadcrumb) }),
  };
}

export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  if (!breadcrumb.data) return breadcrumb;
  const data = redactDeep(breadcrumb.data);
  for (const key of ['url', 'from', 'to']) {
    if (typeof data[key] === 'string') data[key] = stripQueryAndFragment(data[key]);
  }
  return { ...breadcrumb, data };
}
