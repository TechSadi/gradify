import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ThemeToggle } from '@/components/common/ThemeToggle';
import { cn } from '@/lib/utils';

interface FocusHeaderProps {
  title: string;
  /** The section the page belongs to. Makes a breadcrumb; the page then has its own h1. */
  parent?: { label: string; href: string };
  /** A line under the h1, such as the exam's question count and time. Not with `parent`. */
  subtitle?: string | undefined;
  /** Next to the title, such as whether the draft is saved. */
  status?: ReactNode;
  /** The page's actions. */
  children?: ReactNode;
  /** A row of tabs under the title, sitting on the header's bottom border. */
  tabs?: ReactNode;
}

/** For the full-width teacher screens, which have no sidebar or tab bar. */
export function FocusHeader({ title, parent, subtitle, status, children, tabs }: FocusHeaderProps) {
  return (
    <header
      className={cn(
        'sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b bg-card px-4 md:px-7',
        tabs ? 'pt-3' : 'py-3',
      )}
    >
      <div className="flex min-w-0 items-center gap-3.5">
        <Link
          href="/dashboard"
          aria-label="Back to overview"
          className="flex size-11 shrink-0 items-center justify-center rounded-[10px] border text-foreground-sub hover:bg-surface md:size-9"
        >
          <ChevronLeft aria-hidden="true" className="size-[18px]" />
        </Link>
        {parent ? (
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center text-body">
            <Link
              href={parent.href}
              className="flex min-h-11 items-center text-muted-foreground hover:text-foreground md:min-h-9"
            >
              {parent.label}
            </Link>
            <span aria-hidden="true" className="mx-2.5 text-muted-foreground">
              /
            </span>
            <span aria-current="page" className="truncate font-semibold">
              {title}
            </span>
          </nav>
        ) : subtitle ? (
          <div className="min-w-0">
            <h1 className="truncate text-card-title">{title}</h1>
            <p className="text-[13px] break-words text-muted-foreground">{subtitle}</p>
          </div>
        ) : (
          <h1 className="truncate text-card-title">{title}</h1>
        )}
        {status}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ThemeToggle variant="square" />
        {children}
      </div>
      {tabs && <div className="w-full min-w-0 basis-full">{tabs}</div>}
    </header>
  );
}
