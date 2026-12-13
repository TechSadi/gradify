'use client';

import type { UserDTO } from '@gradify/shared';
import { useTheme } from 'next-themes';
import { useEffect } from 'react';
import { THEME_USER_KEY } from './session';

/**
 * Applies the theme saved on the account once per sign-in on this browser (DESIGN-NOTES 9).
 * Afterwards the sun/moon button changes this browser only, until the next sign-in.
 */
export function ThemeSync({ user }: { user: Pick<UserDTO, 'id' | 'theme'> }) {
  const { setTheme } = useTheme();

  useEffect(() => {
    if (localStorage.getItem(THEME_USER_KEY) === user.id) return;
    setTheme(user.theme);
    localStorage.setItem(THEME_USER_KEY, user.id);
  }, [user.id, user.theme, setTheme]);

  return null;
}
