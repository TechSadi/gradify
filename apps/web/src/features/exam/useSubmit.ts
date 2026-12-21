'use client';

import {
  type AttemptResult,
  attemptResultSchema,
  type StudentAttempt,
  type SubmitAttemptBody,
} from '@gradify/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf } from '@/features/auth/formErrors';
import { api, ApiError, NetworkError } from '@/lib/api';
import type { AppSocket } from '@/lib/socket';
import { getSubmitKey, saveResult } from './storage';
import type { ClockSync } from './useAnswer';
import { fetchAttempt, withToken } from './useAttempt';

// Submit (docs/ARCHITECTURE.md, Submit). The waiting answers go first, then one POST with the
// attempt's submit key. The server is idempotent by that key, so a retry after a lost response
// can't submit twice; it answers with the stored result. With no connection it stays submitting and
// sends again once there is one.
//
// A submit because time is up is different: a device that was offline may have missed a pause or a
// resume, so its 0:00 can be wrong. It asks the server for the clock first, and is called off
// (cancel) when the exam is paused or time is left.

/** Waits before each retry of a request that didn't reach the server: 3 retries. */
export const SUBMIT_RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 4_000];

/** Still unreachable after the retries: also tried this often, in case no reconnect is noticed. */
export const SUBMIT_FALLBACK_MS = 10_000;

/** Connected: how long attempt:watch gets to answer before the clock is asked for over HTTP. */
const WATCH_HEAD_START_MS = 2_000;

const postSubmit = (body: SubmitAttemptBody, signal: AbortSignal) => (token: string) =>
  api<AttemptResult>('/api/student/attempt/submit', {
    method: 'POST',
    token,
    body,
    signal,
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
  /** Stops taking changes and sends what is waiting (useAnswer). */
  freeze: () => void;
  /** Whether a pause or a resume could have been missed (useAnswer). */
  sync: ClockSync;
  /** The attempt as read again over HTTP before a time-up submit. May call cancel(). */
  onClock: (data: StudentAttempt) => void;
  /** Refused with SESSION_PAUSED: nothing was submitted, and submit() works again. */
  onPaused: () => void;
  /** Forgets the answers still waiting (useAnswer): called on the way to the result page. */
  leave: () => void;
  /** Its reconnect means the server can be reached again. */
  socket: AppSocket | null;
  retryDelaysMs?: readonly number[];
}

/** submit() for the exam page, cancel() to call it off, showResult() for a result from elsewhere. */
export function useSubmit({
  code,
  sessionId,
  token,
  attemptId,
  flush,
  freeze,
  sync,
  onClock,
  onPaused,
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
  /** The submit under way; aborted when it is called off. */
  const run = useRef<AbortController | null>(null);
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
          if (wake.current === done) wake.current = null;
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

  /** Calls the submit off: its request is dropped and its error forgotten. */
  const cancel = useCallback(() => {
    if (isOver.current) return;
    run.current?.abort();
    run.current = null;
    busy.current = false;
    wake.current?.();
    setError(null);
  }, []);

  /**
   * Waits until the server has said how much time is left: by attempt:watch or, when the socket
   * is slow or blocked, over HTTP. Whoever hears it calls cancel() when the submit was too early.
   */
  const confirmClock = useCallback(
    async (signal: AbortSignal) => {
      const isStopped = () => isOver.current || signal.aborted;
      const watched = sync.whenInSync().then(() => 'known' as const);
      const ask = async (attempt: number): Promise<StudentAttempt | 'known' | 'offline'> => {
        if (attempt > 0) await pause(retryDelaysMs[attempt - 1] ?? SUBMIT_FALLBACK_MS);
        if (!isStopped() && !sync.isInSync() && socket?.socket.connected) {
          await pause(WATCH_HEAD_START_MS);
        }
        if (isStopped() || sync.isInSync()) return 'known';
        try {
          return await fetchAttempt(sessionId, token, signal);
        } catch (failure) {
          // Refused: the submit goes on, and the server decides.
          return failure instanceof NetworkError ? 'offline' : 'known';
        }
      };
      for (let attempt = 0; !isStopped(); attempt += 1) {
        const answer = await Promise.race([watched, ask(attempt)]);
        if (answer === 'offline') continue;
        if (answer !== 'known' && !isStopped()) onClock(answer);
        return;
      }
    },
    [onClock, pause, retryDelaysMs, sessionId, socket, sync, token],
  );

  /** `isTimeUp`: the timer asked for it, not the student. */
  const submit = useCallback(
    async ({ isTimeUp = false }: { isTimeUp?: boolean } = {}) => {
      if (busy.current) return;
      busy.current = true;
      setError(null);
      const controller = new AbortController();
      const { signal } = controller;
      run.current = controller;
      const isStopped = () => isOver.current || signal.aborted;
      try {
        const send = postSubmit({ submitKey: getSubmitKey(attemptId) }, signal);
        // Not in sync: the answers go once the clock is known, below.
        if (isTimeUp && !sync.isInSync()) freeze();
        else await flush();
        for (let attempt = 0; !isStopped(); attempt += 1) {
          if (isTimeUp && !sync.isInSync()) {
            await confirmClock(signal);
            if (isStopped()) return;
            await flush();
            if (isStopped()) return;
          }
          try {
            const result = await withToken(sessionId, token, send);
            // Also when it was called off meanwhile: the server took it.
            if (!isOver.current) showResult(result);
          } catch (failure) {
            if (isStopped()) return;
            if (!(failure instanceof NetworkError)) throw failure;
            // The socket may only look open: what it said before is no longer enough.
            if (isTimeUp) sync.recheck();
            await pause(retryDelaysMs[attempt] ?? SUBMIT_FALLBACK_MS);
          }
        }
      } catch (failure) {
        if (isStopped()) return;
        busy.current = false;
        if (failure instanceof ApiError && failure.code === 'SESSION_PAUSED') onPaused();
        else setError(messageOf(failure));
      }
    },
    [
      attemptId,
      confirmClock,
      flush,
      freeze,
      onPaused,
      pause,
      retryDelaysMs,
      sessionId,
      showResult,
      sync,
      token,
    ],
  );

  return { submit, cancel, showResult, error };
}
