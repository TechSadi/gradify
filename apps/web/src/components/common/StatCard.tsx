import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

interface StatCardProps {
  label: string;
  value: string;
  /** A change or a short note, such as "+2 this week" or "of 1,000". */
  trend?: string;
  isPositive?: boolean;
  /** A grey shape instead of the value. */
  isLoading?: boolean;
  /** `compact` is for a row of five or more, such as the results stats. */
  size?: 'default' | 'compact';
}

export function StatCard({
  label,
  value,
  trend,
  isPositive = false,
  isLoading = false,
  size = 'default',
}: StatCardProps) {
  const isCompact = size === 'compact';
  return (
    <div
      className={cn(
        'flex h-full min-w-0 flex-col justify-between border bg-card',
        isCompact ? 'rounded-option px-[18px] py-4' : 'rounded-card px-[22px] py-5',
      )}
    >
      <p className="text-[13px] font-medium text-muted-foreground">{label}</p>
      {isLoading ? (
        <Skeleton className={cn('w-16', isCompact ? 'mt-1 h-8' : 'mt-2.5 h-10')} />
      ) : (
        <p
          className={cn(
            'flex flex-wrap items-baseline gap-x-2.5 break-words',
            isCompact ? 'mt-1' : 'mt-2.5',
          )}
        >
          <span
            className={cn(
              'leading-tight font-bold tracking-[-0.03em] tabular-nums',
              isCompact ? 'text-[26px]' : 'text-[32px]',
            )}
          >
            {value}
          </span>
          {trend && (
            <span
              className={cn(
                'text-meta font-semibold',
                isPositive ? 'text-success-text' : 'text-muted-foreground',
              )}
            >
              {trend}
            </span>
          )}
        </p>
      )}
    </div>
  );
}
