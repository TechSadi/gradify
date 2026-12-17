import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';

/** Renders with an empty query cache that doesn't retry. */
export function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

type Answer = (body: unknown) => Response | Promise<Response>;

/**
 * Stubs fetch with one answer per "METHOD /path". Anything else fails the test. Undo it with
 * vi.unstubAllGlobals(). Returns what was sent, in order.
 */
export function stubApi(answers: Record<string, Answer>) {
  const sent: { route: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const route = `${init?.method ?? 'GET'} ${url}`;
      const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
      sent.push({ route, body });
      const answer = answers[route];
      if (!answer) throw new Error(`Unexpected request: ${route}`);
      return answer(body);
    }),
  );
  return { sent, bodyOf: (route: string) => sent.find((call) => call.route === route)?.body };
}
