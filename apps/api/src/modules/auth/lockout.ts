import { SIGN_IN_LOCKOUT } from '@gradify/shared';
import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AppError } from '../../common/errors/appError';
import { RATE_LIMIT_STORE, type RateLimitStore, rateLimitKey } from '../../lib/redis';

/**
 * 5 failed sign-ins for one email within 15 minutes lock it for 15 minutes. Counted per email,
 * whether or not an account exists, so a lock reveals nothing. Keys hold a hash, not the email.
 */
@Injectable()
export class LockoutService {
  constructor(
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(LockoutService.name);
  }

  async assertNotLocked(email: string): Promise<void> {
    if ((await this.store.flagTtl(lockKey(email))) !== null) {
      throw new AppError('ACCOUNT_LOCKED');
    }
  }

  async recordFailure(email: string): Promise<void> {
    const { maxFailures, windowMs, lockMs } = SIGN_IN_LOCKOUT;
    const { count } = await this.store.hit(failuresKey(email), maxFailures, windowMs);
    if (count < maxFailures) return;

    await this.store.setFlag(lockKey(email), lockMs);
    // Counting starts again once the lock ends.
    await this.store.del(failuresKey(email));
    this.logger.warn({ security: true, account: lockKey(email) }, 'Sign-in locked after failures');
  }

  async clear(email: string): Promise<void> {
    await this.store.del(failuresKey(email));
  }

  /** Ends a lock early: after a password reset, which proves the teacher owns the email. */
  async unlock(email: string): Promise<void> {
    await this.store.del(lockKey(email));
  }
}

// Callers pass the typed email (sign-in) or the stored one (password checks): one key for both.
const account = (email: string) => email.trim().toLowerCase();
const failuresKey = (email: string) => rateLimitKey('signin-failures', account(email));
const lockKey = (email: string) => rateLimitKey('signin-lock', account(email));
