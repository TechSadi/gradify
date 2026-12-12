import { Injectable } from '@nestjs/common';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import type { UserRow } from './users.serializer';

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
  // Read only to answer hasPassword; it never leaves this function.
  passwordHash: true,
  _count: { select: { oauthAccounts: true } },
} as const;

export type ActiveUser = UserRow & { sessionVersion: number };

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /** A user who isn't deleted, or null. */
  async findActive(id: string, db: Tx = this.prisma): Promise<ActiveUser | null> {
    const user = await db.user.findFirst({ where: { id, deletedAt: null }, select: USER_SELECT });
    if (!user) return null;
    const { passwordHash, _count, ...row } = user;
    return { ...row, hasPassword: passwordHash !== null, googleLinked: _count.oauthAccounts > 0 };
  }
}
