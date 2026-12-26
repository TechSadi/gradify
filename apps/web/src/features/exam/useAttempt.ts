'use client';

import { type StudentAttempt, studentAttemptSchema } from '@gradify/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf } from '@/features/auth/formErrors';
import type { JoinFailure } from '@/features/join/JoinErrorCard';
import { getStudentToken, refreshStudentToken } from '@/features/join/studentApi';
import { api, ApiError } from '@/lib/api';
import { clearQueue, loadQueue, pruneQueue, type QueuedAnswer } from './offlineQueue';
import { isTransient, retryDelayMs } from './retry';
import { markDropped } from './storage';
import { type ServerClock, serverClock } from './useServerClock';

/** How often the first load tries again by itself (about 15 s in all) before it shows an error. */
export const LOAD_RETRIES = 4;

export type AttemptState =
  | { status: 'loading' }
  /** No attempt yet: the Start screen. */
  | { status: 'not_started' }
  /** `queued`: answers this device still had waiting for the server, by question id. */
  | { status: 'ready'; data: StudentAttempt; queued: Record<string, QueuedAnswer> }
  /** The window has closed or not opened yet: the join error card. */
  | { status: 'failed'; failure: JoinFailure }
  /** The token can't be renewed: join again. */
  | { status: 'rejoin' }
  | { status: 'error'; message: string };

const isTokenError = (error: unknown) =>
  error instanceof ApiError && error.status === 401 && error.code === 'TOKEN_EXPIRED';
const isSignedOut = (error: unknown) => error instanceof ApiError && error.status === 401;

/** Calls with the student token, renewing it once from the participant cookie if it expired. */
export async function withToken<T>(
  sessionId: string,
  fallback: string,
  call: (token: string) => Promise<T>,
): Promise<T> {
  try {
    return await call(getStudentToken(sessionId) ?? fallback);
  } catch (error) {
    if (!isTokenError(error)) throw error;
  }
  return call(await refreshStudentToken(sessionId));
}

/**
 * GET /api/student/attempt with the tab's token. Rejects with NOT_FOUND before there is one, and
 * with EXAM_CLOSED when the exam ended without one.
 */
export const fetchAttempt = (sessionId: string, token: string, signal?: AbortSignal) =>
  withToken(sessionId, token, (current) =>
    api<StudentAttempt>('/api/student/attempt', {
      token: current,
      schema: studentAttemptSchema,
      ...(signal ? { signal } : {}),
    }),
  );
const postStart = (token: string) =>
  api<StudentAttempt>('/api/student/attempt/start', {
    method: 'POST',
    token,
    schema: studentAttemptSchema,
  });

function detailString(details: unknown, key: string): string | null {
  const value =
    details && typeof details === 'object' ? (details as Record<string, unknown>)[key] : null;
  return typeof value === 'string' ? value : null;
}

/**
 * The attempt's waiting answers from this device. When the attempt is already finalized they can't
 * be saved any more: they are forgotten, and the result page says so.
 */
async function takeQueue({ attempt, answers }: StudentAttempt) {
  const queued = await loadQueue(attempt.id);
  // After the load, so a jump of the device clock can't delete what this exam needs.
  void pruneQueue(Date.now());
  if (attempt.status === 'in_progress') return queued;
  const isLost = Object.entries(queued).some(
    ([questionId, { clientSeq }]) => (answers[questionId]?.clientSeq ?? 0) < clientSeq,
  );
  if (isLost) markDropped(attempt.id);
  void clearQueue(attempt.id);
  return {};
}

/** The student's attempt: loaded once, created by start() (docs/ARCHITECTURE.md, Start). */
export function useAttempt(
  sessionId: string,
  token: string,
  examTitle: string,
  clock: ServerClock = serverClock,
) {
  const [state, setState] = useState<AttemptState>({ status: 'loading' });
  const [round, setRound] = useState(0);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const isStarting = useRef(false);
  /** The session ended while a start was under way: its answer decides. */
  const hasClosed = useRef(false);

  const ready = useCallback(
    async (data: StudentAttempt, isCancelled: () => boolean = () => false) => {
      clock.sample(data.serverNow);
      const queued = await takeQueue(data);
      if (!isCancelled()) setState({ status: 'ready', data, queued });
    },
    [clock],
  );

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = (retries: number) => {
      fetchAttempt(sessionId, token).then(
        (data) => {
          if (!cancelled) void ready(data, () => cancelled);
        },
        (error: unknown) => {
          if (cancelled) return;
          if (error instanceof ApiError && error.code === 'NOT_FOUND') {
            setState({ status: 'not_started' });
          } else if (error instanceof ApiError && error.code === 'EXAM_CLOSED') {
            setState({ status: 'failed', failure: { code: 'EXAM_CLOSED' } });
          } else if (isSignedOut(error)) {
            setState({ status: 'rejoin' });
          } else if (isTransient(error) && retries < LOAD_RETRIES) {
            // Every student of a live exam loads at once: a busy server isn't an error yet.
            timer = setTimeout(() => load(retries + 1), retryDelayMs(retries, error));
          } else {
            setState({ status: 'error', message: messageOf(error) });
          }
        },
      );
    };
    load(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [sessionId, token, round, ready]);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setRound((n) => n + 1);
  }, []);

  /** Resolves with whether the exam has started. */
  const start = useCallback(async (): Promise<boolean> => {
    isStarting.current = true;
    setStarting(true);
    setStartError(null);
    try {
      await ready(await withToken(sessionId, token, postStart));
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'EXAM_CLOSED') {
        setState({ status: 'failed', failure: { code: 'EXAM_CLOSED' } });
      } else if (error instanceof ApiError && error.code === 'EXAM_NOT_OPEN') {
        const opensAt = detailString(error.details, 'opensAt');
        setState({ status: 'failed', failure: { code: 'EXAM_NOT_OPEN', examTitle, opensAt } });
      } else if (isSignedOut(error)) {
        setState({ status: 'rejoin' });
      } else if (hasClosed.current) {
        setState({ status: 'failed', failure: { code: 'EXAM_CLOSED' } });
      } else {
        setStartError(messageOf(error));
      }
      return false;
    } finally {
      isStarting.current = false;
      setStarting(false);
    }
  }, [sessionId, token, examTitle, ready]);

  /** The session ended before the student started: the closed card. */
  const close = useCallback(() => {
    hasClosed.current = true;
    if (isStarting.current) return;
    setState((before) =>
      before.status === 'not_started'
        ? { status: 'failed', failure: { code: 'EXAM_CLOSED' } }
        : before,
    );
  }, []);

  return { state, retry, start, close, starting, startError };
}
