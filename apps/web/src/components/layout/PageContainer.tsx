import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface PageContainerProps {
  /** `narrow` is for pages that are mostly a form. */
  width?: 'default' | 'narrow';
  children: ReactNode;
}

/** The centred column of a page in the app shell. */
export function PageContainer({ width = 'default', children }: PageContainerProps) {
  return (
    <div
      className={cn(
        'mx-auto flex w-full flex-col gap-[22px]',
        width === 'narrow' ? 'max-w-[900px]' : 'max-w-[1100px]',
      )}
    >
      {children}
    </div>
  );
}
