'use client';

import { Moon, Sun } from 'lucide-react';
import { useTheme } from 'next-themes';
import { useMounted } from '@/hooks/useMounted';
import { cn } from '@/lib/utils';

const VARIANTS = {
  round: 'rounded-full text-foreground-sub hover:bg-surface',
  /** On navy: the public navbar, the stage and the phone top bar. */
  onNavy: 'rounded-full border-navbar-border text-navbar-sub hover:bg-navbar-border/40',
  /** Next to the page actions in the teacher app. */
  square: 'rounded-[11px] bg-card text-foreground-sub hover:bg-surface',
};

interface ThemeToggleProps {
  variant?: keyof typeof VARIANTS;
  className?: string;
}

export function ThemeToggle({ variant = 'round', className }: ThemeToggleProps) {
  const { resolvedTheme, setTheme } = useTheme();
  // The server can't know the theme, so the exact label waits for the browser.
  const isMounted = useMounted();
  const next = resolvedTheme === 'dark' ? 'light' : 'dark';

  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      aria-label={isMounted ? `Switch to ${next} mode` : 'Switch theme'}
      className={cn(
        'flex size-11 shrink-0 items-center justify-center border md:size-10',
        VARIANTS[variant],
        className,
      )}
    >
      {/* CSS picks the icon, so it is right before JavaScript runs. */}
      <Sun aria-hidden="true" className="hidden size-[17px] dark:block" />
      <Moon aria-hidden="true" className="size-[17px] dark:hidden" />
    </button>
  );
}
