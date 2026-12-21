'use client';

import { type AttemptResult, attemptResultSchema, type SubmitAttemptBody } from '@gradify/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf } from '@/features/auth/formErrors';
import { api, NetworkError } from '@/lib/api';
import type { AppSocket } from '@/lib/socket';
import { getSubmitKey, saveResult } from './storage';
import { withToken } from './useAttempt';

// Submit (docs/ARCHITECTURE.md, Submit). The waiting answers go first, then one POST with the
// attempt's submit key. The server is idempotent by that key, so a retry after a lost response
// can't submit twice; it answers with the stored result. With no connection it stays submitting and
// sends again once there is one.

/** Waits before each retry of a request that didn't reach the server: 3 retries. */
export const SUBMIT_RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 4_000];

/** Still unreachable after the retries: also tried this often, in case no reconnect is noticed. */
export const SUBMIT_FALLBACK_MS = 10_000;

const postSubmit = (body: SubmitAttemptBody) => (token: string) =>
  api<AttemptResult>('/api/student/attempt/submit', {
    method: 'POST',
    token,
    body,
    schema: attemptResultSchema,
  });

interface UseSubmitOptions {
  code: string;
  sessionId: string;
  /** The token the page loaded with; renewed by withToken when it expires. */
  token: string;
  attemptId: string;
  /** Sends the waiting answers; resolves when they are saved or can't be any more (useAnswer). */
  flush: () => Promise<void>;
  /** Forgets the answers still waiting (useAnswer): called on the way to the result page. */
  leave: () => void;
  /** Its reconnect means the server can be reached again. */
  socket: AppSocket | null;
  retryDelaysMs?: readonly number[];
}

/** submit() for the exam page, and showResult() for a result that came another way. */
export function useSubmit({
  code,
  sessionId,
  token,
  attemptId,
  flush,
  leave,
  socket,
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
  /** The result came, whichever way, or the page is gone: a submit under way stops. */
  const isOver = useRef(false);
  /** Ends the pause between two requests. */
  const wake = useRef<(() => void) | null>(null);

  useEffect(() => {
    isOver.current = false;
    return () => {
      isOver.current = true;
      wake.current?.();
    };
  }, []);

  useEffect(() => {
    const onReconnect = () => wake.current?.();
    window.addEventListener('online', onReconnect);
    socket?.socket.on('connect', onReconnect);
    return () => {
      window.removeEventListener('online', onReconnect);
      socket?.socket.off('connect', onReconnect);
    };
  }, [socket]);

  /** Waits `ms`, or until the connection is back. */
  const pause = useCallback(
    (ms: number) =>
      new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          wake.current = null;
          resolve();
        };
        const timer = setTimeout(done, ms);
        wake.current = done;
      }),
    [],
  );

  const showResult = useCallback(
    (result?: AttemptResult) => {
      busy.current = true;
      isOver.current = true;
      wake.current?.();
      leave();
      if (result) saveResult(sessionId, result);
      routerRef.current.replace(`/exam/${code}/done`);
    },
    [code, leave, sessionId],
  );

  const submit = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try {
      await flush();
      const send = postSubmit({ submitKey: getSubmitKey(attemptId) });
      for (let attempt = 0; !isOver.current; attempt += 1) {
        try {
          const result = await withToken(sessionId, token, send);
          if (!isOver.current) showResult(result);
        } catch (failure) {
          if (!(failure instanceof NetworkError)) throw failure;
          if (!isOver.current) await pause(retryDelaysMs[attempt] ?? SUBMIT_FALLBACK_MS);
        }
      }
    } catch (failure) {
      if (isOver.current) return;
      busy.current = false;
      setError(messageOf(failure));
    }
  }, [attemptId, flush, pause, retryDelaysMs, sessionId, showResult, token]);

  return { submit, showResult, error };
}
