'use client';

import { joinCodeSchema, type StudentSessionInfo } from '@gradify/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf } from '@/features/auth/formErrors';
import {
  getStudentToken,
  lookupSession,
  readSessionInfo,
  refreshStudentToken,
  saveSessionInfo,
} from '@/features/join/studentApi';
import { ApiError } from '@/lib/api';

export type StudentSessionState =
  | { status: 'loading' }
  | { status: 'ready'; info: StudentSessionInfo; token: string }
  /** No session or token for this tab: join again with the code. */
  | { status: 'rejoin' }
  /** The API couldn't be reached. */
  | { status: 'error'; message: string };

/** The session behind /exam/[code] and the student's token (docs/ARCHITECTURE.md, Student access). */
export async function resolveSession(
  code: string,
): Promise<{ info: StudentSessionInfo; token: string }> {
  // Stored by the join; looked up again in a new tab or after storage was cleared.
  let info = readSessionInfo(code);
  if (!info) {
    info = await lookupSession({ code });
    saveSessionInfo(code, info);
  }
  // The token in this tab, or a new one from the participant cookie.
  const token = getStudentToken(info.sessionId) ?? (await refreshStudentToken(info.sessionId));
  return { info, token };
}

/**
 * Maps the code in the address to the student's session and token. A live session belongs in
 * its waiting room, so it is sent there.
 */
export function useStudentSession(rawCode: string) {
  const router = useRouter();
  // Read in the effect without re-running it.
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  });
  const [state, setState] = useState<StudentSessionState>({ status: 'loading' });
  const [round, setRound] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const parsed = joinCodeSchema.safeParse(rawCode);
    if (!parsed.success) return;
    const code = parsed.data;
    resolveSession(code).then(
      ({ info, token }) => {
        if (cancelled) return;
        if (info.mode === 'live') {
          routerRef.current.replace(`/exam/${code}/lobby`);
          return;
        }
        setState({ status: 'ready', info, token });
      },
      (error: unknown) => {
        if (cancelled) return;
        setState(
          error instanceof ApiError
            ? { status: 'rejoin' }
            : { status: 'error', message: messageOf(error) },
        );
      },
    );
    return () => {
      cancelled = true;
    };
  }, [rawCode, round]);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setRound((n) => n + 1);
  }, []);

  // A code that can't be one: nothing to look up.
  const isCode = joinCodeSchema.safeParse(rawCode).success;
  return { state: isCode ? state : ({ status: 'rejoin' } as const), retry };
}
