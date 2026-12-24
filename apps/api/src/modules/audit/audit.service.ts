import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import type { Tx } from '../../prisma/prisma.service';

interface AuditEntry {
  actorType: 'teacher' | 'student' | 'system';
  actorId: string | null;
  /** The ones recorded so far. docs/ARCHITECTURE.md (Audit log) lists them all. */
  action:
    | 'exam.published'
    | 'session.created'
    | 'session.started'
    | 'session.paused'
    | 'session.resumed'
    | 'session.ended'
    | 'participant.rejoin_allowed'
    | 'attempt.submitted'
    | 'results.exported';
  targetType: 'exam' | 'session' | 'attempt' | 'participant';
  targetId: string;
  /** Ids and facts. Never join codes, student names or answers. */
  metadata?: Prisma.InputJsonObject;
}

@Injectable()
export class AuditService {
  /** Takes the transaction of the action, so neither is stored without the other. */
  async record(tx: Tx, entry: AuditEntry): Promise<void> {
    await tx.auditLog.create({ data: entry });
  }
}
