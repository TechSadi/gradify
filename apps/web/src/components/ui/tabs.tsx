'use client';

import { Tabs as TabsPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const Tabs = TabsPrimitive.Root;

interface TabsListProps extends ComponentProps<typeof TabsPrimitive.List> {
  /** `segmented` filters a list; `underline` switches between parts of a page. */
  variant?: 'segmented' | 'underline';
}

function TabsList({ className, variant = 'segmented', ...props }: TabsListProps) {
  return (
    <TabsPrimitive.List
      data-variant={variant}
      className={cn(
        'group/tabs flex max-w-full overflow-x-auto',
        variant === 'segmented' && 'w-fit gap-0.5 rounded-input bg-surface p-[3px]',
        variant === 'underline' && 'gap-6 border-b',
        className,
      )}
      {...props}
    />
  );
}

function TabsTrigger({ className, ...props }: ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        // The list scrolls sideways and would cut off a focus ring drawn outside.
        'h-11 shrink-0 text-[13px] font-semibold whitespace-nowrap text-foreground-sub transition-colors duration-150 hover:text-foreground focus-visible:-outline-offset-2 disabled:pointer-events-none disabled:opacity-50 data-[state=active]:text-foreground',
        'group-data-[variant=segmented]/tabs:rounded-segment group-data-[variant=segmented]/tabs:px-3.5 group-data-[variant=segmented]/tabs:data-[state=active]:bg-segment-active group-data-[variant=segmented]/tabs:data-[state=active]:shadow-segment md:group-data-[variant=segmented]/tabs:h-[34px]',
        'group-data-[variant=underline]/tabs:border-b-2 group-data-[variant=underline]/tabs:border-transparent group-data-[variant=underline]/tabs:px-1 group-data-[variant=underline]/tabs:data-[state=active]:border-sky md:group-data-[variant=underline]/tabs:h-10',
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({ className, ...props }: ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn('pt-4', className)} {...props} />;
}

export { Tabs, TabsContent, TabsList, TabsTrigger };
