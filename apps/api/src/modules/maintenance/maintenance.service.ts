import { type Plan, PLANS } from '@gradify/shared';
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  Optional,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { reportError } from '../../lib/sentry';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

/** Options, a provider so tests can change the timings and the clock. */
export const MAINTENANCE_OPTIONS = Symbol('MAINTENANCE_OPTIONS');
export interface MaintenanceOptions {
  /** Off only in tests, so that a cleanup can't race them. */
  enabled?: boolean;
  /** The least time between the starts of two runs. */
  intervalMs?: number;
  /** The least time between a run that failed somewhere and the next one. */
  retryMs?: number;
  /** The most rows one step deletes. */
  batchSize?: number;
  /** The most sessions one run deletes. */
  historyBatchSize?: number;
  /** Epoch milliseconds. */
  now?: () => number;
}

const INTERVAL_MS = 6 * 60 * 60_000;
const RETRY_MS = 15 * 60_000;
const BATCH_SIZE = 1_000;
/** One session takes its students, answers and events with it: up to 30,000 answers each. */
const HISTORY_BATCH_SIZE = 20;
const HISTORY_TIMEOUT_MS = 30_000;
const AUDIT_RETENTION_MONTHS = 12;

/** Tables whose rows are useless after `expires_at`. */
type ExpiringTable = 'refresh_tokens' | 'email_codes' | 'password_resets';

interface Step {
  name: string;
  /** Deletes one batch and resolves with the number of rows. */
  run: () => Promise<number>;
}

/**
 * Deletes what is no longer needed (docs/ARCHITECTURE.md, Background work): on boot, then on the
 * first request once `intervalMs` has passed. There is no timer on purpose. Uptime checks keep
 * the process awake all day, so a timer would wake the database when nobody uses the app.
 */
@Injectable()
export class MaintenanceService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(MaintenanceService.name);
  private readonly enabled: boolean;
  private readonly intervalMs: number;
  private readonly retryMs: number;
  private readonly batchSize: number;
  private readonly historyBatchSize: number;
  private readonly now: () => number;
  private current: Promise<void> | null = null;
  private nextRunAt = 0;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() @Inject(MAINTENANCE_OPTIONS) options: MaintenanceOptions = {},
  ) {
    this.enabled = options.enabled ?? true;
    this.intervalMs = options.intervalMs ?? INTERVAL_MS;
    this.retryMs = options.retryMs ?? RETRY_MS;
    this.batchSize = options.batchSize ?? BATCH_SIZE;
    this.historyBatchSize = options.historyBatchSize ?? HISTORY_BATCH_SIZE;
    this.now = options.now ?? (() => Date.now());
  }

  /** In the background, so the API starts while the database wakes up. */
  onApplicationBootstrap(): void {
    this.start();
  }

  /** Someone used the app, so the database is awake. Never throws and never waits. */
  noteActivity(): void {
    if (this.now() >= this.nextRunAt) this.start();
  }

  /** Before Prisma disconnects: finishes the current step and starts no other. */
  async beforeApplicationShutdown(): Promise<void> {
    this.stopped = true;
    await this.whenIdle();
  }

  /** Resolves once nothing is running. */
  async whenIdle(): Promise<void> {
    await this.current;
  }

  private start(): void {
    if (!this.enabled || this.stopped || this.current) return;
    this.nextRunAt = this.now() + this.intervalMs;
    this.current = this.run().finally(() => {
      this.current = null;
    });
  }

  private async run(): Promise<void> {
    const deleted: Record<string, number> = {};
    let failed = false;
    for (const step of this.steps(new Date(this.now()))) {
      if (this.stopped) return;
      try {
        deleted[step.name] = await step.run();
      } catch (error) {
        failed = true;
        this.logger.error({ err: error, step: step.name }, 'A cleanup step failed');
        reportError(error, { method: 'job', route: 'maintenance' });
      }
    }
    if (failed) this.nextRunAt = this.now() + this.retryMs;
    this.logger.log({ deleted }, 'Cleanup finished');
  }

  private steps(now: Date): Step[] {
    return [
      { name: 'refreshTokens', run: () => this.deleteExpired('refresh_tokens', now) },
      { name: 'emailCodes', run: () => this.deleteExpired('email_codes', now) },
      { name: 'passwordResets', run: () => this.deleteExpired('password_resets', now) },
      { name: 'sessions', run: () => this.deleteHistory(now) },
      { name: 'auditLogs', run: () => this.deleteAuditLogs(now) },
    ];
  }

  private deleteExpired(table: ExpiringTable, now: Date): Promise<number> {
    const name = Prisma.raw(table);
    return this.prisma.transaction(
      (tx) => tx.$executeRaw`
        DELETE FROM ${name} WHERE id IN (
          SELECT id FROM ${name} WHERE expires_at <= ${now}
           ORDER BY expires_at LIMIT ${this.batchSize})`,
    );
  }

  /**
   * Ended sessions past the owner's plan limit, with their students, attempts, answers, events
   * and stats (cascades). The exam and its published versions stay.
   */
  private deleteHistory(now: Date): Promise<number> {
    const tooOld = (Object.keys(PLANS) as Plan[]).map((plan) => {
      const cutoff = monthsBefore(now, PLANS[plan].resultHistoryMonths);
      return Prisma.sql`(u.plan = ${plan}::plan AND s.ended_at < ${cutoff})`;
    });
    return this.prisma.purge(
      (tx) => tx.$executeRaw`
        DELETE FROM exam_sessions WHERE id IN (
          SELECT s.id FROM exam_sessions s JOIN users u ON u.id = s.owner_id
           WHERE s.state = 'ended' AND (${Prisma.join(tooOld, ' OR ')})
           ORDER BY s.ended_at LIMIT ${this.historyBatchSize})`,
      { timeoutMs: HISTORY_TIMEOUT_MS },
    );
  }

  private deleteAuditLogs(now: Date): Promise<number> {
    const cutoff = monthsBefore(now, AUDIT_RETENTION_MONTHS);
    return this.prisma.purge((tx) => this.audit.deleteBefore(tx, cutoff, this.batchSize));
  }
}

/** The same UTC time `months` calendar months earlier, on the last day if that month is shorter. */
export function monthsBefore(date: Date, months: number): Date {
  const result = new Date(date);
  result.setUTCMonth(result.getUTCMonth() - months);
  // 31 March less a month is "31 February", which JavaScript turns into 3 March: go back to day 0.
  if (result.getUTCDate() !== date.getUTCDate()) result.setUTCDate(0);
  return result;
}
