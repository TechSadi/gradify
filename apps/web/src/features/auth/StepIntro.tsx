'use client';

import type { LucideIcon } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { AUTH_DESCRIPTION, AUTH_TITLE } from '@/components/layout/AuthSplit';
import { cn } from '@/lib/utils';

interface StepIntroProps {
  icon: LucideIcon;
  /** `success` for a finished step (green tile); otherwise the sky tile. */
  tone?: 'accent' | 'success';
  title: string;
  children: ReactNode;
  /**
   * Moves focus to the heading on mount, for a step the visitor arrived at from another one,
   * so screen readers announce the new state.
   */
  focusOnMount?: boolean;
}

/** The 56 px icon tile, the page heading and its sub-copy at the top of a multi-step screen. */
export function StepIntro({
  icon: Icon,
  tone = 'accent',
  title,
  children,
  focusOnMount = false,
}: StepIntroProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnMount) heading.current?.focus();
  }, [focusOnMount]);

  return (
    <>
      <span
        className={cn(
          'mb-5 flex size-14 items-center justify-center rounded-2xl',
          tone === 'success' ? 'bg-success-soft text-success-text' : 'bg-sky-soft text-sky-text',
        )}
      >
        <Icon aria-hidden="true" className="size-[26px]" strokeWidth={1.8} />
      </span>
      <h1 ref={heading} tabIndex={-1} className={cn(AUTH_TITLE, 'outline-none')}>
        {title}
      </h1>
      <p className={`mt-2 mb-[26px] break-words ${AUTH_DESCRIPTION}`}>{children}</p>
    </>
  );
}
