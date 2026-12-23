import { sessionResultsSchema, sessionStudentsSchema, sessionTrendsSchema } from '@gradify/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/**
 * One session's results. The students and trends keys start with it, so the live updates,
 * which invalidate this key, fetch all three again.
 */
export const resultsKey = (sessionId: string) => ['results', sessionId] as const;
export const studentsKey = (sessionId: string) => [...resultsKey(sessionId), 'students'] as const;
export const trendsKey = (sessionId: string) => [...resultsKey(sessionId), 'trends'] as const;

const sessionPath = (sessionId: string, rest: string) =>
  `/api/sessions/${encodeURIComponent(sessionId)}/${rest}`;

/** GET /api/sessions/:id/results: the aggregates of one of the teacher's sessions. */
export const useSessionResults = (sessionId: string) =>
  useQuery({
    queryKey: resultsKey(sessionId),
    queryFn: ({ signal }) =>
      api(sessionPath(sessionId, 'results'), { schema: sessionResultsSchema, signal }),
  });

/** GET /api/sessions/:id/students: one row per student, never their answers. */
export const useSessionStudents = (sessionId: string) =>
  useQuery({
    queryKey: studentsKey(sessionId),
    queryFn: ({ signal }) =>
      api(sessionPath(sessionId, 'students'), { schema: sessionStudentsSchema, signal }),
  });

/** GET /api/sessions/:id/trends: average and median of each session of the same exam. */
export const useSessionTrends = (sessionId: string) =>
  useQuery({
    queryKey: trendsKey(sessionId),
    queryFn: ({ signal }) =>
      api(sessionPath(sessionId, 'trends'), { schema: sessionTrendsSchema, signal }),
  });
