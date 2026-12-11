import type { ReactNode } from 'react';
import { ThemeToggle } from '@/components/common/ThemeToggle';
import { cn } from '@/lib/utils';

interface PageHeaderProps {
  title: string;
  /** The small line above the title: a date, a section or "Exams / New exam". */
  eyebrow?: string;
  /** `lg` is for the dashboard. */
  size?: 'default' | 'lg';
  /** The page's actions. */
  children?: ReactNode;
}

/** The top of every page in the app shell. On phones the theme button is in the TopBar. */
export function PageHeader({ title, eyebrow, size = 'default', children }: PageHeaderProps) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="text-[13px] font-medium text-muted-foreground">{eyebrow}</p>}
        <h1
          className={cn(
            'mt-1.5 text-page-title-sm',
            size === 'lg' ? 'md:text-page-title' : 'md:text-[28px]',
          )}
        >
          {title}
        </h1>
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <ThemeToggle variant="square" className="max-md:hidden" />
        {children}
      </div>
    </header>
  );
}
