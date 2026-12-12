import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/appError';
import bundledList from './data/breached-passwords.txt';

const MESSAGE = 'This password is too common. Choose a different one.';

/**
 * The bundled list of breached passwords (no external call). Checked case-insensitively,
 * so "Password12" counts as "password12".
 */
@Injectable()
export class BreachedPasswords {
  private readonly passwords: ReadonlySet<string>;

  constructor(list: string = bundledList) {
    this.passwords = new Set(
      list
        .split(/\r?\n/)
        // "# " starts a comment; entries such as "#1princess" stay.
        .filter((line) => line && !line.startsWith('# '))
        .map((line) => line.toLowerCase()),
    );
  }

  get size(): number {
    return this.passwords.size;
  }

  has(password: string): boolean {
    return this.passwords.has(password.toLowerCase());
  }

  /** Throws the same VALIDATION_ERROR shape as the zod pipe, on the password field. */
  assertNotBreached(password: string, path = 'password'): void {
    if (this.has(password)) {
      throw new AppError('VALIDATION_ERROR', { details: [{ path, message: MESSAGE }] });
    }
  }
}
