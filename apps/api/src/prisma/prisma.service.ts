import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { ENV, type Env } from '../config/env';
import { PrismaClient } from '../generated/prisma/client';

// Neon's free tier is small, and the import worker never connects.
const MAX_CONNECTIONS = 5;
const CONNECT_TIMEOUT_MS = 5_000;
const TRANSACTION_WAIT_MS = 5_000;
const TRANSACTION_TIMEOUT_MS = 10_000;

/** Read it only where it is checked, with `omit: { passwordHash: false }`. */
const OMIT = { user: { passwordHash: true } } as const;

type Client = PrismaClient<never, typeof OMIT>;

/** The client inside a transaction. Services that write take one, so callers can group them. */
export type Tx = Omit<
  Client,
  '$connect' | '$disconnect' | '$on' | '$use' | '$extends' | '$transaction'
>;

export interface TransactionOptions {
  timeoutMs?: number;
}

/** Connects on the first query, so the API starts while the database is asleep. */
@Injectable()
export class PrismaService
  extends PrismaClient<{ adapter: PrismaPg; omit: typeof OMIT }, never, typeof OMIT>
  implements OnApplicationShutdown
{
  private readonly logger = new Logger(PrismaService.name);

  constructor(@Inject(ENV) env: Pick<Env, 'DATABASE_URL'>) {
    super({
      adapter: new PrismaPg({
        connectionString: env.DATABASE_URL,
        max: MAX_CONNECTIONS,
        connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
      }),
      omit: OMIT,
    });
  }

  /** Commits when `run` resolves and rolls back when it throws. Keep slow work outside. */
  transaction<T>(run: (tx: Tx) => Promise<T>, options: TransactionOptions = {}): Promise<T> {
    return this.$transaction((tx) => run(tx), {
      maxWait: TRANSACTION_WAIT_MS,
      timeout: options.timeoutMs ?? TRANSACTION_TIMEOUT_MS,
    });
  }

  /**
   * A transaction that may remove published versions and audit rows, and anonymise audit rows
   * (migration 0002_append_only). Only for account or exam deletion and old-history clean-up.
   */
  purge<T>(run: (tx: Tx) => Promise<T>, options?: TransactionOptions): Promise<T> {
    return this.transaction(async (tx) => {
      // `true` limits the setting to this transaction.
      await tx.$executeRaw`SELECT set_config('app.purge', 'on', true)`;
      return run(tx);
    }, options);
  }

  /** Whether the database answers. */
  async ping(): Promise<boolean> {
    try {
      await this.$queryRaw`SELECT 1`;
      return true;
    } catch (error) {
      this.logger.warn({ err: error }, 'The database did not answer');
      return false;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.$disconnect();
  }
}
