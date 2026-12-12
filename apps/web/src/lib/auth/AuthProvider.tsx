'use client';

import type { UserDTO } from '@gradify/shared';
import {
  createContext,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { api } from '@/lib/api';
import {
  clearSession,
  getServerSession,
  getSession,
  hasSignedInHint,
  refreshSession,
  subscribe,
} from './session';

export type AuthStatus = 'loading' | 'signedIn' | 'signedOut' | 'error';

export interface AuthContextValue {
  status: AuthStatus;
  user: UserDTO | null;
  /** True after signOut(), so the guard sends the teacher to /signin without a `next`. */
  signedOutByUser: boolean;
  signOut: () => Promise<void>;
  /** Tries the page-load refresh again after a network error. */
  retry: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

type Bootstrap = 'pending' | 'done' | 'error';

/**
 * Holds the signed-in teacher for every page. On load it refreshes once, and only when the
 * gr_si hint says there is a refresh cookie, so visitors and students never call the API.
 * Signing in and up happens in features/auth, which store the result with setSession().
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const session = useSyncExternalStore(subscribe, getSession, getServerSession);
  const [bootstrap, setBootstrap] = useState<Bootstrap>('pending');
  const [attempt, setAttempt] = useState(0);
  const [signedOutByUser, setSignedOutByUser] = useState(false);

  useEffect(() => {
    let active = true;
    const needsRefresh = !getSession().user && hasSignedInHint();
    // Strict mode runs this twice; refreshSession() is single flight, so one request is sent.
    (needsRefresh ? refreshSession() : Promise.resolve()).then(
      () => active && setBootstrap('done'),
      () => active && setBootstrap('error'),
    );
    return () => {
      active = false;
    };
  }, [attempt]);

  const signOut = useCallback(async () => {
    setSignedOutByUser(true);
    try {
      await api('/api/auth/signout', { method: 'POST', auth: false });
    } catch {
      // Signed out on this device either way; the refresh token expires on its own.
    } finally {
      clearSession();
    }
  }, []);

  const retry = useCallback(() => {
    setBootstrap('pending');
    setAttempt((count) => count + 1);
  }, []);

  const value = useMemo<AuthContextValue>(() => {
    const status: AuthStatus = session.user
      ? 'signedIn'
      : bootstrap === 'pending'
        ? 'loading'
        : bootstrap === 'error'
          ? 'error'
          : 'signedOut';
    return { status, user: session.user, signedOutByUser, signOut, retry };
  }, [session.user, bootstrap, signedOutByUser, signOut, retry]);

  return <AuthContext value={value}>{children}</AuthContext>;
}
