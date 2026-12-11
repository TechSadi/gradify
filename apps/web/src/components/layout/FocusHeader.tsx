import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ThemeToggle } from '@/components/common/ThemeToggle';

interface FocusHeaderProps {
  title: string;
  /** The page's actions. */
  children?: ReactNode;
}

/** For the full-width teacher screens, which have no sidebar or tab bar. */
export function FocusHeader({ title, children }: FocusHeaderProps) {
  return (
    <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b bg-card px-4 py-3 md:px-7">
      <div className="flex min-w-0 items-center gap-3.5">
        <Link
          href="/dashboard"
          aria-label="Back to overview"
          className="flex size-11 shrink-0 items-center justify-center rounded-[10px] border text-foreground-sub hover:bg-surface md:size-9"
        >
          <ChevronLeft aria-hidden="true" className="size-[18px]" />
        </Link>
        <h1 className="truncate text-card-title">{title}</h1>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ThemeToggle variant="square" />
        {children}
      </div>
    </header>
  );
}
