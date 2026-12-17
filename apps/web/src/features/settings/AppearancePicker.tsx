'use client';

import { type Theme, type UserDTO, userSchema } from '@gradify/shared';
import { useTheme } from 'next-themes';
import { toast } from 'sonner';
import { SegmentedRadio } from '@/components/common/SegmentedRadio';
import { useMounted } from '@/hooks/useMounted';
import { api } from '@/lib/api';
import { updateUser } from '@/lib/auth/session';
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
    <SegmentedRadio
      name="appearance"
      labelledBy={labelledBy}
      options={SETTINGS.appearance.options}
      value={current}
      onChange={(next) => void choose(next)}
    />
  );
}
