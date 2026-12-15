import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/appError';
import { LockoutService } from './lockout';
import { PasswordService } from './password';

/** The parts of a teacher a password check needs. Read `passwordHash` with `omit: false`. */
export interface PasswordHolder {
  email: string;
  passwordHash: string | null;
}

/**
 * Checks a signed-in teacher's current password before a sensitive change (password change,
 * account deletion). Wrong passwords count towards the sign-in lockout, as at sign-in.
 */
@Injectable()
export class CredentialsService {
  constructor(
    private readonly passwords: PasswordService,
    private readonly lockout: LockoutService,
  ) {}

  async assertPassword(user: PasswordHolder, password: string): Promise<void> {
    await this.lockout.assertNotLocked(user.email);
    // An account without a password costs the same time and always fails.
    const valid = user.passwordHash
      ? await this.passwords.verify(user.passwordHash, password)
      : await this.passwords.verifyDummy(password);
    if (!valid) {
      await this.lockout.recordFailure(user.email);
      throw new AppError('INVALID_CREDENTIALS');
    }
    await this.lockout.clear(user.email);
  }
}
