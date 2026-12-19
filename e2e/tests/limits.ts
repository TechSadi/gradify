import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/**
 * Rate-limit counters in the local Redis (docker-compose.yml), which holds nothing else
 * (CLAUDE.md). Commands go through `docker compose exec`, so they can only ever reach the
 * local container, never a real Redis.
 */

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

// Deletes every key matching ARGV[1] and answers how many there were.
const DELETE_MATCHING =
  "local keys = redis.call('KEYS', ARGV[1]) for _, key in ipairs(keys) do redis.call('DEL', key) end return #keys";

function redisCli(args: string[]): string {
  try {
    return execFileSync('docker', ['compose', 'exec', '-T', 'redis', 'redis-cli', ...args], {
      cwd: REPO_ROOT,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  } catch (error) {
    throw new Error('Could not reach the local Redis (is `pnpm db:up` running?)', {
      cause: error,
    });
  }
}

/**
 * Sign-up allows 5 an hour per IP (docs/SECURITY.md), and every e2e request comes from this
 * computer. Tests that sign up call this first, so they never depend on how many ran before.
 */
export function resetSignUpLimit(): void {
  redisCli(['EVAL', DELETE_MATCHING, '0', 'rl:signup:*']);
}

/**
 * Sign-in allows 10 a minute per IP (docs/SECURITY.md). Every e2e request comes from this
 * computer and CI runs two workers, so tests reset it right before each sign-in. Only the
 * per-IP counter: the account lockout keys (rl:signin-failures:, rl:signin-lock:) stay.
 */
export function resetSignInLimit(): void {
  redisCli(['EVAL', DELETE_MATCHING, '0', 'rl:signin:*']);
}

/**
 * Join-code lookups and joins share 10 a minute and 50 an hour per IP, and many wrong codes
 * across all IPs flag join as under attack (docs/SECURITY.md). Every e2e request comes from
 * this computer, so join tests reset the per-IP counters (rl:join-60000ms:, rl:join-3600000ms:),
 * the wrong-code counter (rl:join-wrong:) and the flag (rl:join-anomaly:) first.
 */
export function resetJoinLimit(): void {
  redisCli(['EVAL', DELETE_MATCHING, '0', 'rl:join-*']);
}

/** Empties the local Redis. */
export function flushRedis(): void {
  redisCli(['FLUSHDB']);
}

/**
 * Whether the API counts its limits in this Redis. With no REDIS_URL it counts in memory,
 * and resetSignUpLimit can't help.
 */
export function apiUsesLocalRedis(): boolean {
  return Number(redisCli(['EVAL', "return #redis.call('KEYS', ARGV[1])", '0', 'rl:*'])) > 0;
}
