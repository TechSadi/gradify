import { PLANS } from '@gradify/shared';
import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/appError';
import { PrismaService, type Tx } from '../../prisma/prisma.service';

/** The limits checked so far. The monthly ones (exams, attempts, OCR pages) come in phase 6. */
export type CheckedLimit = 'uploadMaxBytes' | 'storageBytes';

/** usage_counters columns. */
export type UsageCounter = 'storageBytes';

/** `YYYY-MM` in UTC: periods reset on the 1st of each month. */
export function usagePeriod(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}

/**
 * Free-plan limits (docs/ARCHITECTURE.md › Free-plan limits and usage). A soft block at 100% on
 * new actions only.
 */
@Injectable()
export class LimitsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Refuses with LIMIT_REACHED when `amount` more would pass the teacher's plan. */
  async check(userId: string, limit: CheckedLimit, amount: number, db: Tx = this.prisma) {
    const user = await db.user.findUnique({ where: { id: userId }, select: { plan: true } });
    if (!user) throw new AppError('UNAUTHENTICATED');
    const max = PLANS[user.plan][limit];

    // Storage isn't monthly: files stay until deleted, so every period's bytes count.
    const used = limit === 'storageBytes' ? await this.storedBytes(db, userId) : 0n;
    if (used + BigInt(amount) > BigInt(max)) {
      throw new AppError('LIMIT_REACHED', { details: { limit } });
    }
  }

  /** Adds to the current period's counter, in the caller's transaction. */
  async consume(
    tx: Tx,
    userId: string,
    counter: UsageCounter,
    amount: number,
    now: Date = new Date(),
  ): Promise<void> {
    const period = usagePeriod(now);
    const value = BigInt(amount);
    await tx.usageCounter.upsert({
      where: { userId_period: { userId, period } },
      create: { userId, period, [counter]: value },
      update: { [counter]: { increment: value } },
    });
  }

  private async storedBytes(db: Tx, userId: string): Promise<bigint> {
    const { _sum } = await db.usageCounter.aggregate({
      where: { userId },
      _sum: { storageBytes: true },
    });
    return _sum.storageBytes ?? 0n;
  }
}
