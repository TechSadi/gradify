'use client';

import { type AttemptResult, attemptResultSchema, type SubmitAttemptBody } from '@gradify/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf } from '@/features/auth/formErrors';
import { api, NetworkError } from '@/lib/api';
import { getSubmitKey, saveResult } from './storage';
import { withToken } from './useAttempt';

// Submit (docs/ARCHITECTURE.md, Submit). The waiting answers go first, then one POST with the
// attempt's submit key. The server is idempotent by that key, so a retry after a lost response
// can't submit twice; it answers with the stored result.

/** Waits before each retry of a request that didn't reach the server: 3 retries. */
export const SUBMIT_RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 4_000];

const postSubmit = (body: SubmitAttemptBody) => (token: string) =>
  api<AttemptResult>('/api/student/attempt/submit', {
    method: 'POST',
    token,
    body,
    schema: attemptResultSchema,
  });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface UseSubmitOptions {
  code: string;
  sessionId: string;
  /** The token the page loaded with; renewed by withToken when it expires. */
  token: string;
  attemptId: string;
  /** Sends the waiting answers; resolves when they are saved or after a few seconds. */
  flush: () => Promise<void>;
  retryDelaysMs?: readonly number[];
}

/** submit() for the exam page, and showResult() for a result that came another way. */
export function useSubmit({
  code,
  sessionId,
  token,
  attemptId,
  flush,
  retryDelaysMs = SUBMIT_RETRY_DELAYS_MS,
}: UseSubmitOptions) {
  const router = useRouter();
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  });
  const [error, setError] = useState<string | null>(null);
  /** One submit at a time; stays set once the result is in. */
  const busy = useRef(false);

  const showResult = useCallback(
    (result?: AttemptResult) => {
      busy.current = true;
      if (result) saveResult(sessionId, result);
      routerRef.current.replace(`/exam/${code}/done`);
    },
    [code, sessionId],
  );

  const submit = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try {
      await flush();
      const send = postSubmit({ submitKey: getSubmitKey(attemptId) });
      let result: AttemptResult | undefined;
      for (let attempt = 0; result === undefined; attempt += 1) {
        try {
          result = await withToken(sessionId, token, send);
        } catch (failure) {
          const delay = retryDelaysMs[attempt];
          if (!(failure instanceof NetworkError) || delay === undefined) throw failure;
          await sleep(delay);
        }
      }
      showResult(result);
    } catch (failure) {
      busy.current = false;
      setError(messageOf(failure));
    }
  }, [attemptId, flush, retryDelaysMs, sessionId, showResult, token]);

  return { submit, showResult, error };
}
