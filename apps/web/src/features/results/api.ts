import { sessionResultsSchema } from '@gradify/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** One session's results; the live updates fetch it again by this key. */
export const resultsKey = (sessionId: string) => ['results', sessionId] as const;

/** GET /api/sessions/:id/results: the aggregates of one of the teacher's sessions. */
export const useSessionResults = (sessionId: string) =>
  useQuery({
    queryKey: resultsKey(sessionId),
    queryFn: ({ signal }) =>
      api(`/api/sessions/${encodeURIComponent(sessionId)}/results`, {
        schema: sessionResultsSchema,
        signal,
      }),
  });
