'use client';

import { Moon, Sun } from 'lucide-react';
import { useTheme } from 'next-themes';
import { useMounted } from '@/hooks/useMounted';
import { cn } from '@/lib/utils';

export function ThemeToggle({ className }: { className?: string }) {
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
        'flex size-11 shrink-0 items-center justify-center rounded-full border text-foreground-sub hover:bg-surface md:size-10',
        className,
      )}
    >
      {/* CSS picks the icon, so it is right before JavaScript runs. */}
      <Sun aria-hidden="true" className="hidden size-[17px] dark:block" />
      <Moon aria-hidden="true" className="size-[17px] dark:hidden" />
    </button>
  );
}
