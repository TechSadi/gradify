import { randomInt } from 'node:crypto';
import { isAllowedJoinCode, JOIN_CODE_LENGTH } from '@gradify/shared';

/** A random join code. The caller makes sure no active session has it. */
export function createJoinCode(random: (max: number) => number = (max) => randomInt(max)): string {
  for (;;) {
    const code = String(random(10 ** JOIN_CODE_LENGTH)).padStart(JOIN_CODE_LENGTH, '0');
    if (isAllowedJoinCode(code)) return code;
  }
}
