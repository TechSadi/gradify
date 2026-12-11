import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ENV, type Env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';

export interface HealthStatus {
  ok: boolean;
  release: string;
  uptimeSec: number;
  db: 'up' | 'down' | 'unknown';
}

@Injectable()
export class HealthService implements OnModuleDestroy {
  private shuttingDown = false;
  /** The last answer seen. */
  private db: HealthStatus['db'] = 'unknown';

  constructor(
    @Inject(ENV) private readonly env: Pick<Env, 'RENDER_GIT_COMMIT'>,
    @Inject(PrismaService) private readonly prisma: Pick<PrismaService, 'ping'>,
  ) {}

  /** In-process state only. Never query the database here: the keep-awake ping would keep it awake. */
  status(): HealthStatus {
    return {
      ok: !this.shuttingDown,
      release: this.env.RENDER_GIT_COMMIT,
      uptimeSec: Math.floor(process.uptime()),
      db: this.db,
    };
  }

  /** Asks the database. Not for scheduled checks: each call wakes it. */
  async readiness(): Promise<HealthStatus> {
    if (this.shuttingDown) return this.status();
    this.db = (await this.prisma.ping()) ? 'up' : 'down';
    const status = this.status();
    return { ...status, ok: status.ok && this.db === 'up' };
  }

  onModuleDestroy(): void {
    this.shuttingDown = true;
  }
}
