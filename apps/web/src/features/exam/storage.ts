// sessionStorage for the exam tab (docs/ARCHITECTURE.md, Autosave). Storage can be blocked
// (private mode, cookie settings) or full: the exam keeps working from memory then.

/** Answers changed but not acknowledged yet, by question id. */
export const PENDING_KEY = (attemptId: string) => `gr_pa_${attemptId}`;
/** The last `clientSeq` used for the attempt. */
export const SEQ_KEY = (attemptId: string) => `gr_cs_${attemptId}`;
/** Question ids flagged for review. */
export const FLAGS_KEY = (attemptId: string) => `gr_fl_${attemptId}`;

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
