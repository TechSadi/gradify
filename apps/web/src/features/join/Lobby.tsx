'use client';

import { Check } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { JoinCard, StepDots } from './JoinCard';
import { JOIN } from './messages';
import { getJoinedName } from './studentApi';

const subscribe = () => () => {};

/**
 * The waiting room of a live session. A placeholder for now: the live count and the start
 * of the exam come with the socket in a later step.
 */
export function Lobby({ code }: { code: string }) {
  // sessionStorage only exists in the browser: the server renders "You’re in".
  const name = useSyncExternalStore(
    subscribe,
    () => getJoinedName(code),
    () => null,
  );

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
      </div>
    </JoinCard>
  );
}
