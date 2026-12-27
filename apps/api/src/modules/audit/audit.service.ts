import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import type { Tx } from '../../prisma/prisma.service';

const MAX_USER_AGENT_LENGTH = 512;

export interface AuditEntry {
  actorType: 'teacher' | 'student' | 'system';
  actorId: string | null;
  /** The full list: docs/ARCHITECTURE.md (Audit log). */
  action:
    | 'auth.signin'
    | 'auth.signin_failed'
    | 'auth.password_reset'
    | 'auth.signout_all'
    | 'exam.published'
    | 'exam.deleted'
    | 'session.created'
    | 'session.started'
    | 'session.paused'
    | 'session.resumed'
    | 'session.ended'
    | 'participant.rejoin_allowed'
    | 'attempt.submitted'
    | 'results.exported'
    | 'account.deleted';
  targetType: 'user' | 'exam' | 'session' | 'attempt' | 'participant';
  targetId: string;
  /** Ids and facts. Never emails, join codes, student names or answers. */
  metadata?: Prisma.InputJsonObject;
  /** Where a teacher's sign-in action came from. Only `auth.*` rows have it. */
  client?: { ip?: string | undefined; userAgent?: string | undefined };
}

/** The only code that writes `audit_logs`. */
@Injectable()
export class AuditService {
  /** Takes the transaction of the action, so neither is stored without the other. */
  async record(tx: Tx, { client, ...entry }: AuditEntry): Promise<void> {
    await tx.auditLog.create({
      data: {
        ...entry,
        ip: client?.ip ?? null,
        userAgent: client?.userAgent?.slice(0, MAX_USER_AGENT_LENGTH) ?? null,
      },
    });
  }

  /** Forgets who did a deleted teacher's actions. Only inside `PrismaService.purge()`. */
  async anonymise(tx: Tx, userId: string): Promise<void> {
    await tx.auditLog.updateMany({
      where: { actorId: userId },
      data: { actorId: null, ip: null, userAgent: null },
    });
  }

  /** Deletes up to `limit` of the oldest rows from before `cutoff`. Only inside `purge()`. */
  deleteBefore(tx: Tx, cutoff: Date, limit: number): Promise<number> {
    return tx.$executeRaw`
      DELETE FROM audit_logs WHERE id IN (
        SELECT id FROM audit_logs WHERE at < ${cutoff} ORDER BY at LIMIT ${limit})`;
  }
}
