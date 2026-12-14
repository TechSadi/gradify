import { SIGN_IN_LOCKOUT } from '@gradify/shared';
import type { PinoLogger } from 'nestjs-pino';
import { MemoryStore } from '../../lib/redis';
import { LockoutService } from './lockout';

describe('LockoutService', () => {
  let lockout: LockoutService;
  beforeEach(() => {
    const logger = { setContext: jest.fn(), warn: jest.fn() };
    lockout = new LockoutService(new MemoryStore(), logger as unknown as PinoLogger);
  });

  const failTimes = async (email: string, times = SIGN_IN_LOCKOUT.maxFailures) => {
    for (let i = 0; i < times; i++) await lockout.recordFailure(email);
  };

  // Sign-in passes the lower-cased input; password checks pass the stored email.
  it('counts one email in any case as one account', async () => {
    await lockout.recordFailure('A.Ndiaye@Example.edu');
    await failTimes(' a.ndiaye@example.edu ', SIGN_IN_LOCKOUT.maxFailures - 1);
    await expect(lockout.assertNotLocked('A.NDIAYE@EXAMPLE.EDU')).rejects.toMatchObject({
      code: 'ACCOUNT_LOCKED',
    });
  });

  it('clears failures whatever the case', async () => {
    await failTimes('a@example.edu', SIGN_IN_LOCKOUT.maxFailures - 1);
    await lockout.clear('A@Example.edu');
    await lockout.recordFailure('a@example.edu');
    await expect(lockout.assertNotLocked('a@example.edu')).resolves.toBeUndefined();
  });

  it('unlocks whatever the case', async () => {
    await failTimes('a@example.edu');
    await lockout.unlock('A@EXAMPLE.EDU');
    await expect(lockout.assertNotLocked('a@example.edu')).resolves.toBeUndefined();
  });
});
