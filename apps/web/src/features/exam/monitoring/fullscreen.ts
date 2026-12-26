// The browser's Fullscreen API, with Safari's older webkit names (docs/ARCHITECTURE.md, Monitoring:
// Strict). iPhones have neither. The whole document goes full screen, not the exam's own element:
// dialogs and toasts are rendered next to it and would be invisible otherwise.

type WebkitDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => void;
};
type WebkitElement = HTMLElement & { webkitRequestFullscreen?: () => void };

/** `entering`: asked for, and the browser has not answered yet. */
export type FullscreenState = 'on' | 'entering' | 'off';

const CHANGE_EVENTS = ['fullscreenchange', 'webkitfullscreenchange'];
const ERROR_EVENTS = ['fullscreenerror', 'webkitfullscreenerror'];
/** A browser that has not answered by then counts as refusing: nobody may be locked out. */
const ANSWER_TIMEOUT_MS = 3_000;

let isAsking = false;
/** False once exitFullscreen() was called: a request answered later is undone. */
let isWanted = false;
const listeners = new Set<() => void>();

function isOn(): boolean {
  const page = document as WebkitDocument;
  return Boolean(page.fullscreenElement ?? page.webkitFullscreenElement);
}

function requester(): (() => Promise<void> | void) | null {
  const root: WebkitElement = document.documentElement;
  // Typed as always there; iPhones have none.
  const request = (root.requestFullscreen as HTMLElement['requestFullscreen'] | undefined)
    ? () => root.requestFullscreen()
    : root.webkitRequestFullscreen
      ? () => root.webkitRequestFullscreen?.()
      : null;
  const page = document as WebkitDocument;
  const isEnabled =
    (page.fullscreenEnabled as boolean | undefined) ?? page.webkitFullscreenEnabled ?? true;
  return isEnabled ? request : null;
}

export const isFullscreenSupported = (): boolean => requester() !== null;

export const fullscreenState = (): FullscreenState =>
  isOn() ? 'on' : isAsking ? 'entering' : 'off';

/** Calls `listener` when the state may have changed. Returns the way to stop. */
export function subscribeFullscreen(listener: () => void): () => void {
  listeners.add(listener);
  for (const event of CHANGE_EVENTS) document.addEventListener(event, listener);
  return () => {
    listeners.delete(listener);
    for (const event of CHANGE_EVENTS) document.removeEventListener(event, listener);
  };
}

function setAsking(next: boolean) {
  isAsking = next;
  for (const listener of [...listeners]) listener();
}

/**
 * Asks for full screen. Call it directly inside a click: browsers refuse it otherwise. Resolves
 * with whether the page went full screen, within ANSWER_TIMEOUT_MS. Never rejects.
 */
export function enterFullscreen(): Promise<boolean> {
  const request = requester();
  if (!request) return Promise.resolve(false);
  isWanted = true;
  if (isOn()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (hasEntered: boolean) => {
      clearTimeout(timer);
      for (const event of CHANGE_EVENTS) document.removeEventListener(event, onChange);
      for (const event of ERROR_EVENTS) document.removeEventListener(event, onRefused);
      setAsking(false);
      if (hasEntered && !isWanted) exitFullscreen();
      resolve(hasEntered);
    };
    const onChange = () => {
      if (isOn()) finish(true);
    };
    const onRefused = () => finish(isOn());
    const timer = setTimeout(onRefused, ANSWER_TIMEOUT_MS);
    for (const event of CHANGE_EVENTS) document.addEventListener(event, onChange);
    for (const event of ERROR_EVENTS) document.addEventListener(event, onRefused);
    setAsking(true);
    try {
      // The webkit version returns nothing: its events say how it went.
      request()?.then(onChange, onRefused);
    } catch {
      onRefused();
    }
  });
}

/** Leaves full screen, also when a request is still waiting for its answer. */
export function exitFullscreen() {
  isWanted = false;
  if (!isOn()) return;
  const page = document as WebkitDocument;
  try {
    if (page.exitFullscreen as (() => Promise<void>) | undefined) {
      page.exitFullscreen().catch(() => {});
    } else page.webkitExitFullscreen?.();
  } catch {
    // The student can still press Esc.
  }
}
