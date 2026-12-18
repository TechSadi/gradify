import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { JOIN } from './messages';

/** The 640 px card on the navy stage (DESIGN-NOTES 4.6). */
export function JoinCard({ children }: { children: ReactNode }) {
  return (
    <div className="w-full max-w-[640px] rounded-[24px] bg-card px-5 py-7 shadow-popover md:px-12 md:py-11">
      {children}
    </div>
  );
}

/** Three dots: code, name, waiting room. Screen readers hear "Step 2 of 3". */
export function StepDots({ step }: { step: 1 | 2 | 3 }) {
  return (
    <>
      <p className="sr-only">{JOIN.step(step)}</p>
      <div aria-hidden="true" className="mb-[26px] flex justify-center gap-1.5">
        {[1, 2, 3].map((n) => (
          <span
            key={n}
            className={cn(
              'h-1.5 rounded-full',
              n === step ? 'w-7' : 'w-1.5',
              n <= step ? 'bg-sky' : 'bg-border dark:bg-input-border',
            )}
          />
        ))}
      </div>
    </>
  );
}
