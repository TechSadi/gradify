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
}

export function StatCard({
  label,
  value,
  trend,
  isPositive = false,
  isLoading = false,
}: StatCardProps) {
  return (
    <div className="flex h-full flex-col justify-between rounded-card border bg-card px-[22px] py-5">
      <p className="text-[13px] font-medium text-muted-foreground">{label}</p>
      {isLoading ? (
        <Skeleton className="mt-2.5 h-10 w-16" />
      ) : (
        <p className="mt-2.5 flex flex-wrap items-baseline gap-x-2.5">
          <span className="text-[32px] leading-tight font-bold tracking-[-0.03em] tabular-nums">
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
