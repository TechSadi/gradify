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
  /** See Session.signedOutTo: `/signin` after signOut, or what endSession named. */
  signedOutTo: string | null;
  /**
   * Rejects, still signed in, when the API can't do it: only the API can remove the HttpOnly
   * refresh cookie, and looking signed out with it in place would be unsafe on a shared computer.
   */
  signOut: () => Promise<void>;
  /**
   * For sessions the API has already ended (Sign out of all devices, account deleted):
   * forgets this one and leaves for `to`.
   */
  endSession: (to: string) => void;
  /** Tries the page-load refresh again after a network error. */
  retry: () => void;
}

/** Toast for a signOut that rejected. Not in the mockups (DESIGN-NOTES 4.5). */
export const SIGN_OUT_FAILED = 'We couldn’t sign you out. Check your connection and try again.';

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
    await api('/api/auth/signout', { method: 'POST', auth: false });
    clearSession('/signin');
  }, []);

  const endSession = useCallback((to: string) => clearSession(to), []);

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
    const { user, signedOutTo } = session;
    return { status, user, signedOutTo, signOut, endSession, retry };
  }, [session, bootstrap, signOut, endSession, retry]);

  return <AuthContext value={value}>{children}</AuthContext>;
}
