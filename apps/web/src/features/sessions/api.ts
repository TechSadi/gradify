import { publishResultSchema, sessionListSchema } from '@gradify/shared';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export const SESSIONS_KEY = ['sessions'] as const;
const LIST_KEY = [...SESSIONS_KEY, 'list'] as const;

/** Every session that isn't over, and the latest ended ones, with the server's time. */
export const useSessions = () =>
  useQuery({
    queryKey: LIST_KEY,
    queryFn: ({ signal }) => api('/api/sessions', { schema: sessionListSchema, signal }),
  });

/** A session started, ended or was added: the lists and the numbers that follow them. */
export function refreshSessions(client: QueryClient): void {
  for (const queryKey of [SESSIONS_KEY, ['dashboard'], ['exams']]) {
    void client.invalidateQueries({ queryKey });
  }
}

/** Run again: a new lobby for a live session, with a fresh code. */
export function useRunAgain() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) =>
      api(`/api/sessions/${sessionId}/duplicate`, { method: 'POST', schema: publishResultSchema }),
    onSuccess: () => refreshSessions(client),
  });
}
