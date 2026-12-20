import { cva, type VariantProps } from 'class-variance-authority';
// Not from 'radix-ui': in a server component that would ship every Radix component.
import * as Slot from 'radix-ui/slot';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-full border border-transparent text-body font-semibold whitespace-nowrap transition-colors duration-150 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-foreground hover:bg-primary/90',
        secondary: 'border-border bg-card text-foreground hover:bg-surface',
        soft: 'border-sky-soft-border bg-sky-soft text-sky-text hover:border-sky',
        danger: 'bg-danger-solid text-primary-foreground hover:bg-danger-solid-hover',
        /** Opens a destructive step, such as Delete account in the Danger zone. */
        'danger-outline':
          'border-[1.5px] border-danger-text bg-card font-bold text-danger-text hover:bg-danger-soft',
        ghost: 'text-foreground-sub hover:bg-surface hover:text-foreground',
      },
      size: {
        default: 'h-[46px] px-[18px] md:h-[42px]',
        /** The main action of a form or a message card. */
        lg: 'h-[46px] px-[22px] text-[15px] font-bold',
        icon: 'size-11 md:size-10',
        /** Row actions in a settings list: 44 px on phones, 38 px from 768 px. */
        sm: 'h-11 px-3.5 text-[13px] md:h-[38px]',
      },
    },
    defaultVariants: { variant: 'primary', size: 'default' },
  },
);

interface ButtonProps extends ComponentProps<'button'>, VariantProps<typeof buttonVariants> {
  /** Puts the look on the child, such as a link. */
  asChild?: boolean;
}

function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Component = asChild ? Slot.Root : 'button';
  return <Component className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export { Button, buttonVariants };
