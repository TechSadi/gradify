'use client';

import { useTheme } from 'next-themes';
import type { CSSProperties } from 'react';
import { Toaster as Sonner, type ToasterProps } from 'sonner';
import { useMediaQuery } from '@/hooks/useMediaQuery';

// Sonner's own variables, pointed at our tokens.
const COLOURS = {
  '--normal-bg': 'var(--card)',
  '--normal-text': 'var(--foreground)',
  '--normal-border': 'var(--border)',
  '--border-radius': 'var(--radius-input)',
} as CSSProperties;

/** Put one in the layout, then call `toast()` from sonner anywhere. */
function Toaster(props: ToasterProps) {
  const { resolvedTheme } = useTheme();
  const isDesktop = useMediaQuery('(min-width: 768px)');
  return (
    <Sonner
      theme={resolvedTheme === 'dark' ? 'dark' : 'light'}
      position={isDesktop ? 'bottom-right' : 'top-center'}
      style={COLOURS}
      toastOptions={{
        classNames: {
          toast: 'font-sans! shadow-popover!',
          description: 'text-muted-foreground!',
          actionButton: 'bg-primary! text-primary-foreground!',
          cancelButton: 'bg-surface! text-foreground!',
        },
      }}
      {...props}
    />
  );
}

export { Toaster };
