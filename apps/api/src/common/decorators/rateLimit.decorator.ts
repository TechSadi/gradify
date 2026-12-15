import type { RateLimit as Limit } from '@gradify/shared';
import { SetMetadata } from '@nestjs/common';

export const RATE_LIMIT_KEY = 'rateLimit';
export const SKIP_GLOBAL_RATE_LIMIT_KEY = 'skipGlobalRateLimit';

export interface RouteRateLimit extends Limit {
  /** Names the counter, so two routes never share one. */
  name: string;
}

/** A per-IP limit for this route, on top of the global one. Counted in Redis. */
export const RateLimit = (name: string, limit: Limit) =>
  SetMetadata(RATE_LIMIT_KEY, { name, ...limit } satisfies RouteRateLimit);

/** Leaves the route out of the global per-IP limit (health checks). */
export const SkipGlobalRateLimit = () => SetMetadata(SKIP_GLOBAL_RATE_LIMIT_KEY, true);
