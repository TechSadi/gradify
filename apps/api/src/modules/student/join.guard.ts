import { setTimeout as delay } from 'node:timers/promises';
import { JOIN_ANOMALY, JOIN_RATE_LIMITS } from '@gradify/shared';
import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { PinoLogger } from 'nestjs-pino';
import { refuseIfOver } from '../../common/guards/rateLimit.guard';
import { RATE_LIMIT_STORE, type RateLimitStore, rateLimitKey } from '../../lib/redis';

/** The anomaly thresholds, a provider so tests can lower them. */
export const JOIN_ANOMALY_CONFIG = Symbol('JOIN_ANOMALY_CONFIG');
export type JoinAnomalyConfig = typeof JOIN_ANOMALY;

/**
 * Lookups and joins take at least this long, found code or not, so response times don't tell
 * a guesser which codes exist. A provider so tests can set it to 0.
 */
export const JOIN_MIN_RESPONSE_MS = Symbol('JOIN_MIN_RESPONSE_MS');
export const DEFAULT_JOIN_MIN_RESPONSE_MS = 150;

/** Set while join is under a code-guessing attack (docs/SECURITY.md, Student access). */
export const JOIN_ANOMALY_FLAG = rateLimitKey('join-anomaly', 'all');
export const JOIN_WRONG_CODES_KEY = rateLimitKey('join-wrong', 'all');

/** Join-code brute-force protection: per-IP limits and the global wrong-code alarm. */
@Injectable()
export class JoinLimiter {
  constructor(
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
    @Inject(JOIN_ANOMALY_CONFIG) private readonly anomaly: JoinAnomalyConfig,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(JoinLimiter.name);
  }

  /** Lookups and joins share one budget per IP: 10 / min and 50 / hour. */
  async countAttempt(ip: string): Promise<void> {
    for (const { max, windowMs } of JOIN_RATE_LIMITS) {
      refuseIfOver(await this.store.hit(rateLimitKey(`join-${windowMs}ms`, ip), max, windowMs));
    }
  }

  /**
   * Counts a wrong code across all IPs. Past the threshold, flags join for `flagMs`. Detection
   * only for now: join will ask for a CAPTCHA while flagged once one is wired in.
   */
  async countWrongCode(): Promise<void> {
    const { maxWrongCodes, windowMs, flagMs } = this.anomaly;
    const result = await this.store.hit(JOIN_WRONG_CODES_KEY, maxWrongCodes, windowMs);
    if (result.allowed || (await this.underAttack())) return;
    await this.store.setFlag(JOIN_ANOMALY_FLAG, flagMs);
    // No IP, code or name: the alarm is about the volume.
    this.logger.warn({ security: true }, 'Many wrong join codes across all IPs; join flagged');
  }

  async underAttack(): Promise<boolean> {
    return (await this.store.flagTtl(JOIN_ANOMALY_FLAG)) !== null;
  }
}

/** On the lookup and join routes. Counts before anything else is done. */
@Injectable()
export class JoinGuard implements CanActivate {
  constructor(private readonly limiter: JoinLimiter) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const ip = context.switchToHttp().getRequest<Request>().ip ?? 'unknown';
    await this.limiter.countAttempt(ip);
    return true;
  }
}

/** Runs `run`, then waits until at least `minMs` have passed, whether it answered or threw. */
export async function withMinDuration<T>(
  minMs: number,
  run: () => Promise<T>,
  sleep: (ms: number) => Promise<unknown> = delay,
): Promise<T> {
  const started = performance.now();
  try {
    return await run();
  } finally {
    const left = minMs - (performance.now() - started);
    if (left > 0) await sleep(left);
  }
}
