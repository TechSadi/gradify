'use client';

import { joinCodeSchema, type ServerToClientEvents } from '@gradify/shared';
import { Check } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ReplacedCard } from '@/features/exam/ReplacedCard';
import { fetchAttempt } from '@/features/exam/useAttempt';
import { resolveSession } from '@/features/exam/useStudentSession';
import { createSocket, type SocketFatalCode } from '@/lib/socket';
import { JoinCard, StepDots } from './JoinCard';
import { JOIN } from './messages';
import { getJoinedName } from './studentApi';

const subscribe = () => () => {};

interface LobbyState {
  /** Null until the first count arrives. */
  waiting: number | null;
  /** Why the socket stopped for good, such as PARTICIPANT_REPLACED. */
  fatal: SocketFatalCode | null;
}

/**
 * The waiting room's socket (docs/SOCKET-EVENTS.md). Counts the students waiting from
 * lobby:count, and tells the teacher this student is here. On session:started, on opening and
 * on every (re)connect, it asks for the attempt: once there is one, the exam has started for
 * this student and the page moves to it.
 */
function useLobby(rawCode: string): LobbyState {
  const [waiting, setWaiting] = useState<number | null>(null);
  const [fatal, setFatal] = useState<SocketFatalCode | null>(null);
  const router = useRouter();
  // Read in the effect without re-running it.
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  });

  useEffect(() => {
    const parsed = joinCodeSchema.safeParse(rawCode);
    if (!parsed.success) return;
    const code = parsed.data;
    let close = () => {};
    let isActive = true;
    let hasMoved = false;

    resolveSession(code).then(
      ({ info, token }) => {
        if (!isActive) return;
        const { sessionId } = info;

        const resync = () => {
          fetchAttempt(sessionId, token).then(
            () => {
              if (!isActive || hasMoved) return;
              hasMoved = true;
              routerRef.current.replace(`/exam/${code}`);
            },
            // No attempt yet (NOT_FOUND), or offline: keep waiting; the next event checks again.
            () => {},
          );
        };

        // UNAUTHENTICATED or PARTICIPANT_REPLACED: the socket stops. Replaced (the student
        // continued on another device) closes this tab; otherwise the room just stops counting.
        const app = createSocket(
          { kind: 'student', sessionId },
          {
            onFatal: (code) => {
              if (!isActive) return;
              // A closed tab never moves on to the exam.
              if (code === 'PARTICIPANT_REPLACED') hasMoved = true;
              setFatal(code);
            },
          },
        );
        const onCount: ServerToClientEvents['lobby:count'] = (payload) => {
          if (payload.sessionId === sessionId) setWaiting(payload.waiting);
        };
        const onStarted: ServerToClientEvents['session:started'] = (payload) => {
          if (payload.sessionId === sessionId) resync();
        };
        app.socket.on('lobby:count', onCount);
        app.socket.on('session:started', onStarted);
        app.socket.on('connect', resync);
        resync();
        close = () => {
          app.socket.off('lobby:count', onCount);
          app.socket.off('session:started', onStarted);
          app.socket.off('connect', resync);
          app.close();
        };
      },
      // No session or token in this tab: the waiting room shows without a count.
      () => {},
    );

    return () => {
      isActive = false;
      close();
    };
  }, [rawCode]);

  return { waiting, fatal };
}

/** The waiting room of a live session, until the teacher starts the exam. */
export function Lobby({ code }: { code: string }) {
  // sessionStorage only exists in the browser: the server renders "You’re in".
  const name = useSyncExternalStore(
    subscribe,
    () => getJoinedName(code),
    () => null,
  );
  const { waiting, fatal } = useLobby(code);

  if (fatal === 'PARTICIPANT_REPLACED') return <ReplacedCard />;

  return (
    <JoinCard>
      <StepDots step={3} />
      <div className="text-center">
        <span className="mx-auto flex size-16 items-center justify-center rounded-full bg-success-soft">
          <Check aria-hidden="true" className="size-[30px] text-success" strokeWidth={2.6} />
        </span>
        <h1 className="mt-[18px] mb-1.5 text-[24px] leading-tight font-extrabold tracking-[-0.02em] break-words md:text-[26px]">
          {JOIN.lobby.title(name)}
        </h1>
        <p className="text-[15px] leading-[1.6] text-foreground-sub">
          {JOIN.lobby.waiting}
          <br />
          {JOIN.lobby.keepOpen}
        </p>
        <div aria-live="polite" aria-atomic="true">
          {waiting !== null && (
            <p className="mt-6 inline-flex items-center gap-2.5 rounded-full bg-amber-soft px-4 py-2.5 text-[14px] font-semibold text-amber-text">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-amber" />
              {JOIN.lobby.count(waiting)}
            </p>
          )}
        </div>
      </div>
    </JoinCard>
  );
}
