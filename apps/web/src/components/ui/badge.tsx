import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

// Status pills (DESIGN-NOTES 3.3): Draft = neutral, Scheduled = info, Live = success, Closed = amber.
const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center gap-[7px] rounded-full px-2.5 py-[3px] text-meta font-semibold whitespace-nowrap [&_svg:not([class*='size-'])]:size-3",
  {
    variants: {
      variant: {
        neutral: 'bg-neutral-soft text-foreground-sub',
        info: 'bg-info-soft text-info-text',
        success: 'bg-success-soft text-success-text',
        amber: 'bg-amber-soft text-amber-text',
        warning: 'bg-warning-soft text-warning-text',
        danger: 'bg-danger-soft text-danger-text',
        sky: 'bg-sky-soft text-sky-text',
      },
    },
    defaultVariants: { variant: 'neutral' },
  },
);

type Variant = NonNullable<VariantProps<typeof badgeVariants>['variant']>;

const DOT: Record<Variant, string> = {
  neutral: 'bg-draft-dot',
  info: 'bg-scheduled-dot',
  success: 'bg-live-dot',
  amber: 'bg-closed-dot',
  warning: 'bg-warning',
  danger: 'bg-danger',
  sky: 'bg-sky',
};

interface BadgeProps extends ComponentProps<'span'> {
  variant?: Variant;
  dot?: boolean;
}

/** Always give it a text label: colour alone is not enough. */
function Badge({ className, variant = 'neutral', dot = false, children, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props}>
      {dot && <span aria-hidden="true" className={cn('size-1.5 rounded-full', DOT[variant])} />}
      {children}
    </span>
  );
}

export { Badge, badgeVariants };
