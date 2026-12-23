import { randomBytes, randomInt } from 'node:crypto';
import { isAllowedJoinCode, JOIN_CODE_LENGTH } from '@gradify/shared';

/** A random join code. The caller makes sure no active session has it. */
export function createJoinCode(random: (max: number) => number = (max) => randomInt(max)): string {
  for (;;) {
    const code = String(random(10 ** JOIN_CODE_LENGTH)).padStart(JOIN_CODE_LENGTH, '0');
    if (isAllowedJoinCode(code)) return code;
  }
}

/**
 * A UUIDv7 (RFC 9562), like the database's `uuid(7)` default: 48 bits of milliseconds, then
 * random bits. For rows whose id is needed before the insert, such as an attempt's shuffle seed.
 */
export function uuidv7(now: number = Date.now(), random: Buffer = randomBytes(16)): string {
  const bytes = Buffer.from(random.subarray(0, 16));
  bytes.writeUIntBE(now, 0, 6);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The milliseconds a UUIDv7 was made at, or null for anything else. */
export function uuidv7Time(id: string): number | null {
  if (!UUID_V7.test(id)) return null;
  return parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
}
