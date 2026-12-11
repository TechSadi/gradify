import { cn } from '@/lib/utils';

interface UsageMeterProps {
  label: string;
  used: number;
  limit: number;
  /** Follows the numbers, such as "attempts this month". */
  unit?: string;
  format?: (value: number) => string;
  /** `row` for Settings, `compact` for the card in the sidebar. */
  variant?: 'row' | 'compact';
  /** Amber marks the limit that is used most. */
  isHighlighted?: boolean;
}

const formatNumber = (value: number) => value.toLocaleString('en');

/** How much of a plan limit is used. */
export function UsageMeter({
  label,
  used,
  limit,
  unit,
  format = formatNumber,
  variant = 'row',
  isHighlighted = false,
}: UsageMeterProps) {
  const isCompact = variant === 'compact';
  const percent = Math.min(100, Math.round((used / limit) * 100));
  const text = [format(used), 'of', format(limit), unit].filter(Boolean).join(' ');

  const bar = (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={limit}
      aria-valuenow={Math.min(used, limit)}
      aria-valuetext={text}
      className={cn('rounded-full', isCompact ? 'h-1 bg-sidebar-track' : 'h-2 bg-track')}
    >
      <div
        className={cn('h-full rounded-full', isCompact || isHighlighted ? 'bg-amber' : 'bg-sky')}
        style={{ width: `${percent}%` }}
      />
    </div>
  );

  if (isCompact) {
    return (
      <div className="rounded-input border border-sidebar-border bg-sidebar-card p-3.5 text-meta leading-tight text-sidebar-foreground">
        <div className="mb-2.5 flex justify-between">
          <span className="font-semibold">{label}</span>
          <span className="text-sidebar-muted">{percent}%</span>
        </div>
        {bar}
        <p className="mt-2 text-sidebar-muted">{text}</p>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-2 flex justify-between gap-3 text-body">
        <span className="font-semibold">{label}</span>
        <span className="text-muted-foreground">
          <strong className="font-bold text-foreground">{format(used)}</strong>
          {text.slice(format(used).length)}
        </span>
      </div>
      {bar}
    </div>
  );
}
