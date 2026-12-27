import type { DeleteAccountInput, UpdateUserInput } from '@gradify/shared';
import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/appError';
import { definedOnly } from '../../lib/definedOnly';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import { SocketHub } from '../../realtime/socketHub';
import { AuditService } from '../audit/audit.service';
import { CredentialsService } from '../auth/credentials';
import type { UserRow } from './users.serializer';
import { StorageCleanup } from './storageCleanup';

const USER_SELECT = {
  id: true,
  email: true,
  emailVerifiedAt: true,
  name: true,
  displayTitle: true,
  school: true,
  avatarKey: true,
  plan: true,
  theme: true,
  notifyResultsReady: true,
  notifyImportFinished: true,
  notifyUsage80: true,
  sessionVersion: true,
  passwordChangedAt: true,
  // Read only to answer hasPassword; it never leaves this function.
  passwordHash: true,
  oauthAccounts: { where: { provider: 'google' }, select: { email: true }, take: 1 },
} as const;

export type ActiveUser = UserRow & { sessionVersion: number };

const EMAIL_MISMATCH = 'This doesn’t match your account email.';
const PASSWORD_MISSING = 'Enter your password.';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly credentials: CredentialsService,
    private readonly storage: StorageCleanup,
    private readonly hub: SocketHub,
    private readonly audit: AuditService,
  ) {}

  /** A user who isn't deleted, or null. */
  async findActive(id: string, db: Tx = this.prisma): Promise<ActiveUser | null> {
    const user = await db.user.findFirst({ where: { id, deletedAt: null }, select: USER_SELECT });
    if (!user) return null;
    const { passwordHash, oauthAccounts, ...row } = user;
    return {
      ...row,
      hasPassword: passwordHash !== null,
      googleEmail: oauthAccounts[0]?.email ?? null,
    };
  }

  /** Saves profile, appearance or notification changes; returns the teacher. */
  async update(id: string, changes: UpdateUserInput): Promise<ActiveUser> {
    return this.prisma.transaction(async (tx) => {
      const { count } = await tx.user.updateMany({
        where: { id, deletedAt: null },
        data: definedOnly(changes),
      });
      const user = count > 0 ? await this.findActive(id, tx) : null;
      if (!user) throw new AppError('UNAUTHENTICATED');
      return user;
    });
  }

  /**
   * Deletes the teacher and everything they own (docs/ARCHITECTURE.md, DELETE /api/users/me):
   * the cascades remove exams, versions, sessions, attempts and sign-in data; audit rows stay
   * without who did them. Their files in storage are deleted afterwards.
   */
  async delete(id: string, input: DeleteAccountInput): Promise<void> {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, email: true, passwordHash: true },
    });
    if (!user) throw new AppError('UNAUTHENTICATED');
    // The schema lower-cases confirmEmail; emails are stored as typed in a citext column.
    if (input.confirmEmail !== user.email.toLowerCase()) {
      throw fieldError('confirmEmail', EMAIL_MISMATCH);
    }
    if (user.passwordHash) {
      if (input.password === undefined) throw fieldError('password', PASSWORD_MISSING);
      await this.credentials.assertPassword(user, input.password);
    }

    await this.prisma.purge(async (tx) => {
      // First: it waits for a sign-in still being saved, whose audit row is then anonymised too.
      await tx.user.delete({ where: { id: user.id } });
      await this.audit.anonymise(tx, user.id);
      await this.audit.record(tx, {
        actorType: 'teacher',
        actorId: null,
        action: 'account.deleted',
        targetType: 'user',
        targetId: user.id,
      });
    });
    // Committed: their token is refused from now on, so the closed sockets can't come back.
    this.hub.disconnectTeacher(user.id);
    await this.storage.scheduleUserPurge(user.id);
  }
}

const fieldError = (path: string, message: string) =>
  new AppError('VALIDATION_ERROR', { details: [{ path, message }] });
