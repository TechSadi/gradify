import type { UserDTO } from '@gradify/shared';
import type { Plan, Theme } from '../../generated/prisma/client';

/** What the serializer needs. `hasPassword` and `googleEmail` are worked out by the query. */
export interface UserRow {
  id: string;
  email: string;
  emailVerifiedAt: Date | null;
  name: string;
  displayTitle: string | null;
  school: string | null;
  avatarKey: string | null;
  plan: Plan;
  theme: Theme;
  notifyResultsReady: boolean;
  notifyImportFinished: boolean;
  notifyUsage80: boolean;
  hasPassword: boolean;
  passwordChangedAt: Date | null;
  /** The linked Google account's address, or null when none is linked. */
  googleEmail: string | null;
}

/** The one place a user becomes a response. Copies an explicit list of fields. */
export function toUserDTO(row: UserRow): UserDTO {
  return {
    id: row.id,
    email: row.email,
    emailVerified: row.emailVerifiedAt !== null,
    name: row.name,
    displayTitle: row.displayTitle,
    school: row.school,
    // Avatars arrive with the settings screen.
    avatarUrl: null,
    plan: row.plan,
    theme: row.theme,
    notifyResultsReady: row.notifyResultsReady,
    notifyImportFinished: row.notifyImportFinished,
    notifyUsage80: row.notifyUsage80,
    hasPassword: row.hasPassword,
    passwordChangedAt: row.hasPassword ? (row.passwordChangedAt?.toISOString() ?? null) : null,
    googleLinked: row.googleEmail !== null,
    googleEmail: row.googleEmail,
  };
}
