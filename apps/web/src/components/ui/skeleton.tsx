import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** A grey shape where text will be. Say that it is loading to screen readers next to it. */
function Skeleton({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      aria-hidden="true"
      className={cn('animate-pulse rounded-[8px] bg-track', className)}
      {...props}
    />
  );
}

export { Skeleton };
