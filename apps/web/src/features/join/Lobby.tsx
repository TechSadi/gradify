'use client';

import { joinCodeSchema, type ServerToClientEvents } from '@gradify/shared';
import { Check } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { resolveSession } from '@/features/exam/useStudentSession';
import { createSocket } from '@/lib/socket';
import { JoinCard, StepDots } from './JoinCard';
import { JOIN } from './messages';
import { getJoinedName } from './studentApi';

const subscribe = () => () => {};

/**
 * How many students are waiting, from lobby:count (docs/SOCKET-EVENTS.md). Null until the first
 * count arrives. The socket also tells the teacher this student is here.
 */
function useWaitingCount(rawCode: string): number | null {
  const [waiting, setWaiting] = useState<number | null>(null);

  useEffect(() => {
    const parsed = joinCodeSchema.safeParse(rawCode);
    if (!parsed.success) return;
    let close = () => {};
    let isActive = true;

    resolveSession(parsed.data).then(
      ({ info }) => {
        if (!isActive) return;
        const { sessionId } = info;
        // UNAUTHENTICATED or PARTICIPANT_REPLACED: the socket stops; the start of the exam
        // (step 3.2) sends the student on, so the waiting room just stops counting.
        const app = createSocket({ kind: 'student', sessionId }, {});
        const onCount: ServerToClientEvents['lobby:count'] = (payload) => {
          if (payload.sessionId === sessionId) setWaiting(payload.waiting);
        };
        app.socket.on('lobby:count', onCount);
        close = () => {
          app.socket.off('lobby:count', onCount);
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

  return waiting;
}

/** The waiting room of a live session. The start of the exam comes in step 3.2. */
export function Lobby({ code }: { code: string }) {
  // sessionStorage only exists in the browser: the server renders "You’re in".
  const name = useSyncExternalStore(
    subscribe,
    () => getJoinedName(code),
    () => null,
  );
  const waiting = useWaitingCount(code);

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
