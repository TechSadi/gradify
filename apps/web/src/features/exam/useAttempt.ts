'use client';

import { type StudentAttempt, studentAttemptSchema } from '@gradify/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf } from '@/features/auth/formErrors';
import type { JoinFailure } from '@/features/join/JoinErrorCard';
import { getStudentToken, refreshStudentToken } from '@/features/join/studentApi';
import { api, ApiError } from '@/lib/api';
import { type ServerClock, serverClock } from './useServerClock';

export type AttemptState =
  | { status: 'loading' }
  /** No attempt yet: the Start screen. */
  | { status: 'not_started' }
  | { status: 'ready'; data: StudentAttempt }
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

const getAttempt = (token: string) =>
  api<StudentAttempt>('/api/student/attempt', { token, schema: studentAttemptSchema });

/** GET /api/student/attempt with the tab's token. Rejects with NOT_FOUND before there is one. */
export const fetchAttempt = (sessionId: string, token: string) =>
  withToken(sessionId, token, getAttempt);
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
    (data: StudentAttempt) => {
      clock.sample(data.serverNow);
      setState({ status: 'ready', data });
    },
    [clock],
  );

  useEffect(() => {
    let cancelled = false;
    withToken(sessionId, token, getAttempt).then(
      (data) => {
        if (!cancelled) ready(data);
      },
      (error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiError && error.code === 'NOT_FOUND') {
          setState({ status: 'not_started' });
        } else if (isSignedOut(error)) {
          setState({ status: 'rejoin' });
        } else {
          setState({ status: 'error', message: messageOf(error) });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [sessionId, token, round, ready]);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setRound((n) => n + 1);
  }, []);

  const start = useCallback(async () => {
    isStarting.current = true;
    setStarting(true);
    setStartError(null);
    try {
      ready(await withToken(sessionId, token, postStart));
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
