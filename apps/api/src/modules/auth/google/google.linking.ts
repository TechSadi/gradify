import { MAX_TEACHER_NAME_LENGTH, MIN_TEACHER_NAME_LENGTH } from '@gradify/shared';
import type { GoogleIdentity } from './google.client';

/** An account that may belong to this Google account. */
export interface LinkCandidate {
  id: string;
  deletedAt: Date | null;
  emailVerifiedAt: Date | null;
  /** The Google accounts already linked to it. */
  googleSubs: string[];
}

export type GoogleLinkDecision =
  | { kind: 'signIn'; userId: string }
  /** `resetPassword`: the account was never verified, so its password is dropped. */
  | { kind: 'link'; userId: string; resetPassword: boolean }
  | { kind: 'create'; name: string }
  | { kind: 'refuse'; reason: 'deleted' | 'other_google_account' };

/**
 * Which account a Google sign-in opens (docs/SECURITY.md, Authentication):
 * 1. the one already linked to this Google account (`sub`), whatever its email is now;
 * 2. else the one with the same email, which Google has verified. An account that was never
 *    verified loses its password: whoever set it never proved they own the address;
 * 3. else a new verified account without a password.
 * Deleted accounts and accounts linked to another Google account are refused.
 */
export function decideGoogleLink({
  identity,
  linked,
  sameEmail,
}: {
  identity: GoogleIdentity;
  linked: LinkCandidate | null;
  sameEmail: LinkCandidate | null;
}): GoogleLinkDecision {
  if (linked) {
    return linked.deletedAt
      ? { kind: 'refuse', reason: 'deleted' }
      : { kind: 'signIn', userId: linked.id };
  }
  if (sameEmail) {
    if (sameEmail.deletedAt) return { kind: 'refuse', reason: 'deleted' };
    if (sameEmail.googleSubs.some((sub) => sub !== identity.sub)) {
      return { kind: 'refuse', reason: 'other_google_account' };
    }
    return { kind: 'link', userId: sameEmail.id, resetPassword: !sameEmail.emailVerifiedAt };
  }
  return { kind: 'create', name: nameFromGoogle(identity) };
}

/** The Google profile name, or the start of the email when there is no usable name. */
export function nameFromGoogle({ email, name }: Pick<GoogleIdentity, 'email' | 'name'>): string {
  const fit = (value: string) =>
    value.trim().replace(/\s+/g, ' ').slice(0, MAX_TEACHER_NAME_LENGTH);
  for (const candidate of [name ?? '', email.split('@', 1)[0] ?? '', email]) {
    const fitted = fit(candidate);
    if (fitted.length >= MIN_TEACHER_NAME_LENGTH) return fitted;
  }
  return fit(email);
}
