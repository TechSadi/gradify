import { IMPORT_FILE_RETENTION_MS, PLANS } from '@gradify/shared';
import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/appError';
import { PrismaService, type Tx } from '../../prisma/prisma.service';

/** The limits checked so far. Exams and attempts per month come in phase 6. */
export type CheckedLimit = 'uploadMaxBytes' | 'storageBytes';

/** usage_counters columns. */
export type UsageCounter = 'storageBytes' | 'ocrPages';

/** Monthly limits that can be asked how much is left. */
export type MonthlyLimit = 'ocrPages';

const MONTHLY_PLAN_LIMIT = { ocrPages: 'ocrPagesPerMonth' } as const;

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

    // Storage isn't monthly: every period's bytes count until their file is deleted.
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
    // storage_bytes is a bigint column; the monthly counters are integers.
    const value = counter === 'storageBytes' ? BigInt(amount) : amount;
    await tx.usageCounter.upsert({
      where: { userId_period: { userId, period } },
      create: { userId, period, [counter]: value },
      update: { [counter]: { increment: value } },
    });
  }

  /**
   * What is left of a monthly limit in the period of `now`, never below 0. A teacher who no
   * longer exists has nothing left.
   */
  async remaining(
    userId: string,
    limit: MonthlyLimit,
    now: Date = new Date(),
    db: Tx = this.prisma,
  ): Promise<number> {
    const user = await db.user.findUnique({ where: { id: userId }, select: { plan: true } });
    if (!user) return 0;
    const counter = await db.usageCounter.findUnique({
      where: { userId_period: { userId, period: usagePeriod(now) } },
      select: { ocrPages: true },
    });
    const used = counter?.[limit] ?? 0;
    return Math.max(0, PLANS[user.plan][MONTHLY_PLAN_LIMIT[limit]] - used);
  }

  /**
   * The counters less the import files that the bucket's lifecycle rule has deleted: nothing tells
   * the API when that happens, so it goes by the job's age. Deleting an exam takes its jobs and
   * their bytes away together, so nothing is taken off twice.
   */
  private async storedBytes(db: Tx, userId: string): Promise<bigint> {
    const counted = await db.usageCounter.aggregate({
      where: { userId },
      _sum: { storageBytes: true },
    });
    const expired = await db.importJob.aggregate({
      where: {
        ownerId: userId,
        createdAt: { lt: new Date(Date.now() - IMPORT_FILE_RETENTION_MS) },
      },
      _sum: { fileSize: true },
    });
    return (counted._sum.storageBytes ?? 0n) - BigInt(expired._sum.fileSize ?? 0);
  }
}
