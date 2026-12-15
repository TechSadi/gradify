'use client';

import { type Theme, type UserDTO, userSchema } from '@gradify/shared';
import { useTheme } from 'next-themes';
import { toast } from 'sonner';
import { useMounted } from '@/hooks/useMounted';
import { api } from '@/lib/api';
import { updateUser } from '@/lib/auth/session';
import { cn } from '@/lib/utils';
import { SETTINGS } from './messages';

const THEMES = new Set<string>(SETTINGS.appearance.options.map((option) => option.id));
const isTheme = (value: string | undefined): value is Theme => !!value && THEMES.has(value);

/**
 * Light / Dark / System as a segmented control. Applies at once in this browser and saves it on
 * the account, so it follows the teacher to their next sign-in (DESIGN-NOTES 9).
 */
export function AppearancePicker({ user, labelledBy }: { user: UserDTO; labelledBy: string }) {
  const { theme, setTheme } = useTheme();
  const mounted = useMounted();
  // The server doesn't know this browser's choice; the account's stands in until hydration.
  const current: Theme = mounted && isTheme(theme) ? theme : user.theme;

  const choose = async (next: Theme) => {
    const previous = current;
    setTheme(next);
    try {
      updateUser(
        await api('/api/users/me', { method: 'PATCH', body: { theme: next }, schema: userSchema }),
      );
    } catch {
      setTheme(previous);
      toast.error(SETTINGS.appearance.failed);
    }
  };

  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      className="flex w-fit max-w-full gap-0.5 rounded-[11px] bg-surface p-[3px]"
    >
      {SETTINGS.appearance.options.map((option) => (
        <label
          key={option.id}
          className={cn(
            'flex h-11 cursor-pointer items-center rounded-segment px-3.5 text-[13px] font-semibold whitespace-nowrap transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring has-[:focus-visible]:outline-solid md:h-[34px]',
            current === option.id
              ? 'bg-segment-active text-foreground shadow-segment'
              : 'text-foreground-sub hover:text-foreground',
          )}
        >
          <input
            type="radio"
            name="appearance"
            value={option.id}
            checked={current === option.id}
            onChange={() => void choose(option.id)}
            className="sr-only"
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}
