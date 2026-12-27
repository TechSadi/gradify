import {
  type ClientIntegrityEventType,
  INTEGRITY_MERGE_MS,
  type IntegrityEventType,
  type MonitoringLevel,
  type SessionSettings,
  VIOLATION_TYPES,
} from '@gradify/shared';

/** The rules of docs/ARCHITECTURE.md, Monitoring, without the database. */

/** A stored event and when the student's browser says it happened. */
export interface StoredEvent {
  id: string;
  clientAt: number;
}

/**
 * The stored event (of the same type) that one with client time `at` repeats: a resend after a
 * lost ack, or the return that brings the duration. Client times only: events kept while offline
 * arrive in one burst and are still distinct.
 */
export function sameEvent<T extends StoredEvent>(stored: readonly T[], at: number): T | undefined {
  let closest: T | undefined;
  for (const event of stored) {
    const gap = Math.abs(event.clientAt - at);
    if (gap >= INTEGRITY_MERGE_MS) continue;
    if (!closest || gap < Math.abs(closest.clientAt - at)) closest = event;
  }
  return closest;
}

/** The duration to write on a merged event, or null when the stored one stays. */
export function longerDuration(stored: number | null, sent: number | undefined): number | null {
  if (sent === undefined || (stored !== null && sent <= stored)) return null;
  return sent;
}

/** Leaving the exam raises `violationCount`; blocked actions and other devices never do. */
export function countsAsViolation(type: IntegrityEventType): boolean {
  return (VIOLATION_TYPES as readonly string[]).includes(type);
}

/** Off records nothing; full screen is only asked for in Strict. */
export function recordsType(level: MonitoringLevel, type: ClientIntegrityEventType): boolean {
  if (level === 'off') return false;
  return level === 'strict' || (type !== 'fullscreen_exit' && type !== 'fullscreen_unsupported');
}

/** Whether this many violations submit the exam. Only in Strict, and only with a limit set. */
export function reachedLimit(
  settings: Pick<SessionSettings, 'monitoring' | 'strictAutoSubmitAfter'>,
  violationCount: number,
): boolean {
  return (
    settings.monitoring === 'strict' &&
    settings.strictAutoSubmitAfter !== null &&
    violationCount >= settings.strictAutoSubmitAfter
  );
}
