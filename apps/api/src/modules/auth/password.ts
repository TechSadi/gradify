import { hash, type Options, verify } from '@node-rs/argon2';
import { Injectable } from '@nestjs/common';

// Algorithm.Argon2id. The enum is a const enum, which isolatedModules can't read.
const ARGON2ID = 2;

// ARCHITECTURE.md, Passwords: the OWASP minimum, and it fits in 512 MB.
const ARGON2: Options = {
  algorithm: ARGON2ID,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
};

@Injectable()
export class PasswordService {
  /** A hash of a password nobody has, so a miss costs as much time as a real check. */
  private dummyHash: Promise<string> | undefined;

  hash(password: string): Promise<string> {
    return hash(password, ARGON2);
  }

  async verify(passwordHash: string, password: string): Promise<boolean> {
    try {
      return await verify(passwordHash, password);
    } catch {
      // A damaged hash can't match anything.
      return false;
    }
  }

  /** For an unknown email or an account without a password: same work, always false. */
  async verifyDummy(password: string): Promise<false> {
    this.dummyHash ??= this.hash('dummy password that is never accepted');
    await this.verify(await this.dummyHash, password);
    return false;
  }
}
