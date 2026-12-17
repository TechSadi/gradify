'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { ApiError } from '@/lib/apiErrors';

const STALE_MS = 30_000;
const MAX_RETRIES = 2;

/** Another try can help when the API is unreachable or failing, not when it refuses. */
export const shouldRetry = (failures: number, error: Error) =>
  failures < MAX_RETRIES && !(error instanceof ApiError && error.status < 500);

/**
 * The cache for REST data on teacher pages. Give it the teacher's id as `key`, so one teacher
 * never sees another's data. Refetches when a page opens or the tab gets focus, never on a
 * timer (CLAUDE.md, free-tier rules).
 */
export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { staleTime: STALE_MS, retry: shouldRetry } },
      }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
