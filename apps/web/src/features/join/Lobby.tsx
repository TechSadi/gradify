'use client';

import { joinCodeSchema, type ServerToClientEvents } from '@gradify/shared';
import { Check, ShieldAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { STUDENT_EXAM } from '@/features/exam/messages';
import { ReplacedCard } from '@/features/exam/ReplacedCard';
import { isTransient, retryDelayMs } from '@/features/exam/retry';
import { fetchAttempt } from '@/features/exam/useAttempt';
import { resolveSession } from '@/features/exam/useStudentSession';
import { ApiError, NetworkError } from '@/lib/api';
import { createSocket, type SocketFatalCode } from '@/lib/socket';
import { JoinCard, StepDots } from './JoinCard';
import { JoinErrorCard, type JoinFailure } from './JoinErrorCard';
import { JOIN } from './messages';
import { getJoinedName } from './studentApi';

const subscribe = () => () => {};

/** After session:started each student leaves within this long, so a class doesn't load at once. */
export const START_SPREAD_MS = 1_000;

const CLOSED: JoinFailure = { code: 'EXAM_CLOSED' };
const isClosed = (error: unknown) => error instanceof ApiError && error.code === 'EXAM_CLOSED';

interface LobbyState {
  /** Null until the first count arrives. */
  waiting: number | null;
  /** Why the socket stopped for good, such as PARTICIPANT_REPLACED. */
  fatal: SocketFatalCode | null;
  /** The exam ended without an attempt for this student. */
  closed: boolean;
  /** Browser monitoring isn't off: students are told before the exam starts. */
  isMonitored: boolean;
}

/**
 * The waiting room's socket (docs/SOCKET-EVENTS.md). Counts the students waiting from
 * lobby:count, and tells the teacher this student is here. On session:started the page moves to
 * the exam, which loads the attempt. On opening, on every (re)connect and on session:ended it asks
 * for the attempt, in case an event was missed: with one the page moves to it, NOT_FOUND keeps
 * waiting, EXAM_CLOSED shows the closed card, and a busy or unreachable server is asked again.
 */
function useLobby(rawCode: string): LobbyState {
  const [waiting, setWaiting] = useState<number | null>(null);
  const [fatal, setFatal] = useState<SocketFatalCode | null>(null);
  const [closed, setClosed] = useState(false);
  const [isMonitored, setMonitored] = useState(false);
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
    let closeSocket = () => {};
    /** The page was left or moves on, the exam is closed, or the socket stopped for good. */
    let isOver = false;
    /** The next retry, or the move to the exam. */
    let timer: ReturnType<typeof setTimeout> | undefined;

    const stop = () => {
      isOver = true;
      clearTimeout(timer);
    };
    const moveToExam = () => {
      stop();
      routerRef.current.replace(`/exam/${code}`);
    };
    const showClosed = () => {
      stop();
      closeSocket();
      setClosed(true);
    };

    const enter = (sessionId: string, token: string) => {
      let isAsking = false;
      /** Something happened while asking: that answer may be old. */
      let isStale = false;
      let hasEnded = false;
      let retries = 0;
      /** The retry only waits for the network, so a reconnect needn't wait it out. */
      let canHurry = false;

      const ask = () => {
        timer = undefined;
        isAsking = true;
        isStale = false;
        fetchAttempt(sessionId, token).then(
          () => {
            if (!isOver) moveToExam();
          },
          (error: unknown) => {
            isAsking = false;
            if (isOver) return;
            if (isClosed(error)) return showClosed();
            if (isTransient(error)) {
              canHurry = error instanceof NetworkError;
              timer = setTimeout(ask, retryDelayMs(retries, error));
              retries += 1;
              return;
            }
            retries = 0;
            if (isStale) ask();
            else if (hasEnded) showClosed();
            // Otherwise no attempt yet: the next event asks again.
          },
        );
      };
      const resync = () => {
        if (isOver) return;
        if (isAsking) {
          isStale = true;
          return;
        }
        if (timer !== undefined && !canHurry) return;
        clearTimeout(timer);
        ask();
      };

      // UNAUTHENTICATED or PARTICIPANT_REPLACED: the socket stops. Replaced (the student
      // continued on another device) closes this tab; otherwise the room just stops counting.
      const app = createSocket(
        { kind: 'student', sessionId },
        {
          onFatal: (code) => {
            // A closed tab never moves on to the exam, even when it was about to.
            if (isOver && code !== 'PARTICIPANT_REPLACED') return;
            stop();
            setFatal(code);
          },
        },
      );
      const onCount: ServerToClientEvents['lobby:count'] = (payload) => {
        if (payload.sessionId === sessionId) setWaiting(payload.waiting);
      };
      // The attempt was made before this was sent: the exam page loads it.
      const onStarted: ServerToClientEvents['session:started'] = (payload) => {
        if (payload.sessionId !== sessionId || isOver) return;
        stop();
        timer = setTimeout(moveToExam, Math.random() * START_SPREAD_MS);
      };
      // This student may still have an attempt, if they missed the start.
      const onEnded: ServerToClientEvents['session:ended'] = (payload) => {
        if (payload.sessionId !== sessionId) return;
        hasEnded = true;
        resync();
      };
      app.socket.on('lobby:count', onCount);
      app.socket.on('session:started', onStarted);
      app.socket.on('session:ended', onEnded);
      app.socket.on('connect', resync);
      closeSocket = () => {
        app.socket.off('lobby:count', onCount);
        app.socket.off('session:started', onStarted);
        app.socket.off('session:ended', onEnded);
        app.socket.off('connect', resync);
        app.close();
      };
      resync();
    };

    const open = (retries: number) => {
      resolveSession(code).then(
        ({ info, token }) => {
          if (isOver) return;
          setMonitored(info.monitoring !== 'off');
          enter(info.sessionId, token);
        },
        (error: unknown) => {
          if (isOver) return;
          if (isClosed(error)) showClosed();
          else if (isTransient(error)) {
            timer = setTimeout(() => open(retries + 1), retryDelayMs(retries, error));
          }
          // No session or token in this tab: the waiting room shows without a count.
        },
      );
    };
    open(0);

    return () => {
      stop();
      closeSocket();
    };
  }, [rawCode]);

  return { waiting, fatal, closed, isMonitored };
}

/** The waiting room of a live session, until the teacher starts the exam. */
export function Lobby({ code }: { code: string }) {
  // sessionStorage only exists in the browser: the server renders "You’re in".
  const name = useSyncExternalStore(
    subscribe,
    () => getJoinedName(code),
    () => null,
  );
  const { waiting, fatal, closed, isMonitored } = useLobby(code);
  const router = useRouter();

  if (fatal === 'PARTICIPANT_REPLACED') return <ReplacedCard />;
  if (closed) return <JoinErrorCard failure={CLOSED} onAction={() => router.push('/join')} />;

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
      {isMonitored && (
        <p className="mt-6 flex items-start gap-2.5 rounded-input bg-info-soft px-4 py-3 text-[14px] text-info-text">
          <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {STUDENT_EXAM.monitored}
        </p>
      )}
    </JoinCard>
  );
}
