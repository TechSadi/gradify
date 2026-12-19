import {
  ANSWER_SAVE_RATE_LIMIT,
  ATTEMPT_WATCH_RATE_LIMIT,
  type ClientEventName,
  CLOCK_RATE_LIMIT,
  INTEGRITY_RATE_LIMIT,
  LIVE_WATCH_RATE_LIMIT,
  type RateLimit,
  REJOIN_RATE_LIMIT,
  SESSION_COMMAND_RATE_LIMIT,
} from '@gradify/shared';
import { type HitResult, MemoryStore, type RateLimitStore, rateLimitKey } from '../lib/redis';
import type { SocketIdentity } from './types';

interface EventLimit {
  /** Events with the same bucket share one budget. */
  bucket: string;
  limit: RateLimit;
}

const LIVE_WATCH: EventLimit = { bucket: 'ws-live-watch', limit: LIVE_WATCH_RATE_LIMIT };
const SESSION_COMMAND: EventLimit = {
  bucket: 'ws-session-command',
  limit: SESSION_COMMAND_RATE_LIMIT,
};

/** One limit per client event (docs/SOCKET-EVENTS.md, Rate limits). */
export const SOCKET_RATE_LIMITS: Record<ClientEventName, EventLimit> = {
  'live:watch': LIVE_WATCH,
  'live:unwatch': LIVE_WATCH,
  'session:start': SESSION_COMMAND,
  'session:pause': SESSION_COMMAND,
  'session:resume': SESSION_COMMAND,
  'session:end': SESSION_COMMAND,
  'participant:allow-rejoin': { bucket: 'ws-allow-rejoin', limit: REJOIN_RATE_LIMIT },
  'attempt:watch': { bucket: 'ws-attempt-watch', limit: ATTEMPT_WATCH_RATE_LIMIT },
  'answer:save': { bucket: 'ws-answer-save', limit: ANSWER_SAVE_RATE_LIMIT },
  'clock:ping': { bucket: 'ws-clock-ping', limit: CLOCK_RATE_LIMIT },
  'integrity:event': { bucket: 'ws-integrity', limit: INTEGRITY_RATE_LIMIT },
};

/** The rate limit identity: every tab of a teacher or a participant shares one budget. */
export function identityKey(identity: SocketIdentity): string {
  return identity.kind === 'teacher'
    ? `teacher:${identity.userId}`
    : `participant:${identity.participantId}`;
}

/**
 * Per-identity limits for client events. Always in memory, never Redis: one server process in
 * v1, and autosave traffic would use up the free Redis budget (CLAUDE.md, Free-tier rules).
 */
export class SocketRateLimiter {
  constructor(private readonly store: RateLimitStore = new MemoryStore()) {}

  hit(event: ClientEventName, identity: string): Promise<HitResult> {
    const { bucket, limit } = SOCKET_RATE_LIMITS[event];
    return this.store.hit(rateLimitKey(bucket, identity), limit.max, limit.windowMs);
  }
}
