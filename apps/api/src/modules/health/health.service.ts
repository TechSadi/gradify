import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ENV, type Env } from '../../config/env';

export interface HealthStatus {
  ok: boolean;
  release: string;
  uptimeSec: number;
  db: 'up' | 'down' | 'unknown';
}

@Injectable()
export class HealthService implements OnModuleDestroy {
  private shuttingDown = false;

  constructor(@Inject(ENV) private readonly env: Pick<Env, 'RENDER_GIT_COMMIT'>) {}

  /** In-process state only. Never query the database here: the keep-awake ping would keep it awake. */
  status(): HealthStatus {
    return {
      ok: !this.shuttingDown,
      release: this.env.RENDER_GIT_COMMIT,
      uptimeSec: Math.floor(process.uptime()),
      db: 'unknown',
    };
  }

  /** Runs SELECT 1 once Prisma exists (step 0.5). Until then the database is 'unknown'. */
  readiness(): HealthStatus {
    return this.status();
  }

  onModuleDestroy(): void {
    this.shuttingDown = true;
  }
}
