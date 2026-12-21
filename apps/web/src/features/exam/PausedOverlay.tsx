'use client';

import { Pause } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { STUDENT_EXAM } from './messages';

const { paused: copy } = STUDENT_EXAM;

/**
 * "Paused by your teacher" over the exam (step 3.2, DESIGN-NOTES 4.7). A modal dialog that
 * can't be closed: it goes away when the teacher resumes. The page behind is made `inert` by
 * the exam, so nothing there can be reached or changed. Takes the focus while it shows and
 * gives it back after.
 */
export function PausedOverlay() {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => {
    const before = document.activeElement;
    dialogRef.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-overlay p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        aria-live="assertive"
        tabIndex={-1}
        className="w-full max-w-[480px] rounded-[24px] bg-card px-5 py-7 text-center shadow-popover outline-none md:px-10 md:py-10"
      >
        <span className="mx-auto mb-[18px] flex size-16 items-center justify-center rounded-full bg-amber-soft text-amber-text">
          <Pause aria-hidden="true" className="size-[30px]" strokeWidth={1.8} />
        </span>
        <h2
          id={titleId}
          className="text-[24px] leading-tight font-extrabold tracking-[-0.02em] break-words"
        >
          {copy.title}
        </h2>
        <p
          id={bodyId}
          className="mt-2.5 text-[15px] leading-[1.55] break-words text-foreground-sub"
        >
          {copy.body}
        </p>
      </div>
    </div>
  );
}
