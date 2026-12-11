import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  /** One call to action at most. */
  children?: ReactNode;
  className?: string;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  children,
  className,
}: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center px-4 py-10 text-center', className)}>
      <span className="mb-4 flex size-16 items-center justify-center rounded-full bg-sky-soft text-sky-text">
        <Icon aria-hidden="true" className="size-6" />
      </span>
      <h2 className="text-[18px] leading-snug font-bold">{title}</h2>
      <p className="mt-1.5 max-w-[420px] text-body text-foreground-sub">{description}</p>
      {children && <div className="mt-5">{children}</div>}
    </div>
  );
}
