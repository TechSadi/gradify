import { participantDetailsSchema } from '@gradify/shared';
import { useQuery } from '@tanstack/react-query';
import { resultsKey } from '@/features/results/api';
import { api } from '@/lib/api';

/** Under the results key, so the live updates fetch it again with the rest. */
export const participantKey = (sessionId: string, participantId: string) =>
  [...resultsKey(sessionId), 'participant', participantId] as const;

/**
 * GET /api/sessions/:id/participants/:pid: one student's totals, times and flags, never their
 * answers. Asks only while a student is open.
 */
export const useParticipantDetails = (sessionId: string, participantId: string | null) =>
  useQuery({
    queryKey: participantKey(sessionId, participantId ?? ''),
    queryFn: ({ signal }) =>
      api(
        `/api/sessions/${encodeURIComponent(sessionId)}/participants/${encodeURIComponent(participantId ?? '')}`,
        { schema: participantDetailsSchema, signal },
      ),
    enabled: participantId !== null,
  });
