'use client';

import { Switch as SwitchPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

function Switch({ className, ...props }: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      className={cn(
        // ::after makes the touch area 44 px tall without changing the look.
        'relative inline-flex h-6 w-10 shrink-0 items-center rounded-full bg-track transition-colors duration-150 after:absolute after:-inset-2.5 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-sky',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="pointer-events-none block size-[18px] translate-x-[3px] rounded-full bg-primary-foreground shadow-segment transition-transform duration-150 data-[state=checked]:translate-x-[19px]" />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
