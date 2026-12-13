// Types and a constant only: this runs on every page (root layout), so no zod here.
import { type AuthResponse, SIGNED_IN_COOKIE, type UserDTO } from '@gradify/shared';
import { fetchOrThrow, toApiError } from '@/lib/apiErrors';

/**
 * The signed-in teacher and their access token, in memory only (never localStorage,
 * docs/SECURITY.md). Plain module state, so lib/api.ts and AuthProvider share it.
 */
export interface Session {
  accessToken: string | null;
  user: UserDTO | null;
}

const SIGNED_OUT: Session = { accessToken: null, user: null };

let session: Session = SIGNED_OUT;
const listeners = new Set<() => void>();

function update(next: Session): void {
  session = next;
  for (const listener of listeners) listener();
}

export const getSession = (): Session => session;
/** For useSyncExternalStore on the server: always signed out. */
export const getServerSession = (): Session => SIGNED_OUT;

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setSession({ accessToken, user }: AuthResponse): void {
  update({ accessToken, user });
}

/** Replaces the signed-in teacher, such as after verifying their email. Keeps the token. */
export function updateUser(user: UserDTO): void {
  if (session.accessToken) update({ ...session, user });
}

/** Which teacher's saved theme this browser last applied (ThemeSync). Not a secret. */
export const THEME_USER_KEY = 'gr-theme-user';

/** Forgets the session and the signed-in hint (the API clears it too; this covers a lost response). */
export function clearSession(): void {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${SIGNED_IN_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax${secure}`;
  // The next sign-in applies the account's theme again.
  localStorage.removeItem(THEME_USER_KEY);
  if (session !== SIGNED_OUT) update(SIGNED_OUT);
}

/** The `gr_si` cookie: a hint that a refresh cookie exists. It grants nothing. */
export function hasSignedInHint(): boolean {
  return document.cookie.split('; ').some((pair) => pair === `${SIGNED_IN_COOKIE}=1`);
}

export type RefreshResult = 'signedIn' | 'signedOut';

let inFlight: Promise<RefreshResult> | null = null;

/**
 * Trades the refresh cookie for a new access token. Single flight: callers that arrive while a
 * refresh is running share it, because the cookie rotates and sending the old one twice would
 * look like theft (REFRESH_TOKEN_REUSED) and sign the teacher out everywhere.
 * Resolves 'signedOut' when the API refuses; throws NetworkError when it can't be reached.
 */
export function refreshSession(): Promise<RefreshResult> {
  inFlight ??= runRefresh().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function runRefresh(): Promise<RefreshResult> {
  const res = await fetchOrThrow('/api/auth/refresh', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  });
  if (res.ok) {
    setSession((await res.json()) as AuthResponse);
    return 'signedIn';
  }
  if (res.status === 401) {
    clearSession();
    return 'signedOut';
  }
  throw await toApiError(res);
}
