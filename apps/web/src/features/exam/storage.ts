// sessionStorage for the exam tab (docs/ARCHITECTURE.md, Autosave). Storage can be blocked
// (private mode, cookie settings) or full: the exam keeps working from memory then.

import { type AttemptResult, attemptResultSchema } from '@gradify/shared';

/** Answers changed but not acknowledged yet, by question id. */
export const PENDING_KEY = (attemptId: string) => `gr_pa_${attemptId}`;
/** The last `clientSeq` used for the attempt. */
export const SEQ_KEY = (attemptId: string) => `gr_cs_${attemptId}`;
/** Question ids flagged for review. */
export const FLAGS_KEY = (attemptId: string) => `gr_fl_${attemptId}`;
/** The idempotency key of the attempt's submit: every retry and tab reload sends the same one. */
export const SUBMIT_KEY = (attemptId: string) => `gr_sk_${attemptId}`;
/** The score from submit or `attempt:submitted`, by session (the done page knows only the code). */
export const RESULT_KEY = (sessionId: string) => `gr_rs_${sessionId}`;
/** Set when the server refused a waiting answer because time ran out (DEADLINE_PASSED). */
export const DROPPED_KEY = (attemptId: string) => `gr_dr_${attemptId}`;
/** Set once the server was told that this browser has no full screen (Strict). */
export const UNSUPPORTED_KEY = (attemptId: string) => `gr_fu_${attemptId}`;

function tabStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** The parsed value, or null when missing, unreadable or not JSON. */
export function readJson(key: string): unknown {
  try {
    const raw = tabStorage()?.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

export function writeJson(key: string, value: unknown) {
  try {
    tabStorage()?.setItem(key, JSON.stringify(value));
  } catch {
    // Full or blocked: memory still has it.
  }
}

/** Keys made in this page load, for when storage is blocked. */
const memoryKeys = new Map<string, string>();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The attempt's submit key: made once, then the same one for every retry, reload and tab. */
export function getSubmitKey(attemptId: string): string {
  const stored = readJson(SUBMIT_KEY(attemptId));
  if (typeof stored === 'string' && UUID.test(stored)) return stored;
  const key = memoryKeys.get(attemptId) ?? crypto.randomUUID();
  memoryKeys.set(attemptId, key);
  writeJson(SUBMIT_KEY(attemptId), key);
  return key;
}

/** The cached result of the session's attempt, or null when missing or not in the current shape. */
export function readResult(sessionId: string): AttemptResult | null {
  const parsed = attemptResultSchema.safeParse(readJson(RESULT_KEY(sessionId)));
  return parsed.success ? parsed.data : null;
}

export function saveResult(sessionId: string, result: AttemptResult) {
  writeJson(RESULT_KEY(sessionId), result);
}

export function markDropped(attemptId: string) {
  writeJson(DROPPED_KEY(attemptId), true);
}

export function wasDropped(attemptId: string): boolean {
  return readJson(DROPPED_KEY(attemptId)) === true;
}
