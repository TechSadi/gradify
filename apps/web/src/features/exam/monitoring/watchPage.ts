import {
  type ClientIntegrityEventType,
  INTEGRITY_MERGE_MS,
  WINDOW_BLUR_MIN_MS,
} from '@gradify/shared';
import { fullscreenState, subscribeFullscreen } from './fullscreen';

// Notices when the student leaves the exam (docs/ARCHITECTURE.md, Monitoring). One tab switch can
// hide the page, take its focus and end full screen, in any order: one absence is one event, from
// leaving until the page is visible and has the focus again.

export interface DepartureReport {
  /** The student left, at this device time (epoch ms). */
  record(type: ClientIntegrityEventType, at: number): void;
  /** They are back from the departure recorded with the same type and time. */
  finish(type: ClientIntegrityEventType, at: number, durationMs: number): void;
}

interface Departure {
  type: ClientIntegrityEventType;
  at: number;
}

const isVisible = () => document.visibilityState === 'visible';
const isHere = () => isVisible() && document.hasFocus();

/**
 * Watches the page until the returned function is called, which also ends an absence still going
 * on. A student who is already away when it starts (they left while the exam was paused) is
 * watched from their return.
 */
export function watchPage(report: DepartureReport, isStrict: boolean): () => void {
  /** Reported, and the student is not back yet. */
  let absence: Departure | null = null;
  /** Away without a report of its own: left before the start, or part of a reported exit. */
  let isAwayUnreported = !isHere();
  /** The focus was lost then: reported once it lasts WINDOW_BLUR_MIN_MS. */
  let blurredAt: number | null = null;
  let blurTimer: ReturnType<typeof setTimeout> | undefined;
  /** Full screen ended then: reported after INTEGRITY_MERGE_MS, unless the page is hidden too. */
  let exitedAt: number | null = null;
  let exitTimer: ReturnType<typeof setTimeout> | undefined;
  /** The reported exit, until the page is in full screen again. */
  let exit: Departure | null = null;
  /** The page became visible then, but does not have the focus yet. */
  let seenAt: number | null = null;
  let lastReturn = -Infinity;
  /** The page is being unloaded: a reload or a navigation, which also hides it. */
  let isLeaving = false;
  let wasFullscreen = fullscreenState() === 'on';

  const isAway = () => absence !== null || isAwayUnreported;

  const start = (type: ClientIntegrityEventType, at: number): Departure => {
    report.record(type, at);
    return { type, at };
  };
  const end = ({ type, at }: Departure, endedAt: number) => report.finish(type, at, endedAt - at);

  const forgetBlur = () => {
    clearTimeout(blurTimer);
    blurredAt = null;
  };
  const forgetExit = () => {
    clearTimeout(exitTimer);
    exitedAt = null;
  };

  const reportExit = () => {
    if (exitedAt === null) return;
    exit = start('fullscreen_exit', exitedAt);
    forgetExit();
    // The focus went with it: the same absence.
    if (blurredAt !== null) {
      forgetBlur();
      isAwayUnreported = true;
    }
  };

  const comeBack = (at: number) => {
    if (blurredAt !== null && exitedAt === null && at - blurredAt > WINDOW_BLUR_MIN_MS) {
      // Its timer didn't run in time, such as on a device that slept.
      absence = start('window_blur', blurredAt);
    }
    forgetBlur();
    if (isAway()) lastReturn = at;
    if (absence) end(absence, at);
    absence = null;
    isAwayUnreported = false;
    seenAt = null;
  };

  const onVisibility = () => {
    if (isLeaving) return;
    if (isVisible()) {
      if (document.hasFocus()) comeBack(Date.now());
      else seenAt = Date.now();
      return;
    }
    const now = Date.now();
    seenAt = null;
    // Hidden wins over a blur, and over an exit unless that one is older (its timer was late).
    forgetBlur();
    if (exitedAt !== null && now - exitedAt >= INTEGRITY_MERGE_MS) reportExit();
    forgetExit();
    if (!isAway()) absence = start('tab_hidden', now);
  };

  // Only the window's own blur: an element's doesn't bubble, so dialogs, toasts and the phone's
  // keyboard never get here.
  const onBlur = () => {
    if (isLeaving || !isVisible() || isAway() || blurredAt !== null) return;
    blurredAt = Date.now();
    blurTimer = setTimeout(() => {
      // Full screen ended while the focus was away: one absence, reported as the exit.
      if (exitedAt !== null) return reportExit();
      const at = blurredAt;
      forgetBlur();
      if (at !== null && isVisible() && !document.hasFocus()) absence = start('window_blur', at);
    }, WINDOW_BLUR_MIN_MS);
  };

  const onFocus = () => {
    if (!isLeaving && isVisible()) comeBack(Date.now());
  };

  /** Using the page is being back, for browsers that don't report the focus after a return. */
  const onInput = () => {
    if (isVisible() && (isAway() || blurredAt !== null)) comeBack(seenAt ?? Date.now());
  };

  const onFullscreen = () => {
    const isFullscreen = fullscreenState() === 'on';
    if (isFullscreen === wasFullscreen) return;
    wasFullscreen = isFullscreen;
    if (isLeaving) return;
    const now = Date.now();
    if (isFullscreen) {
      reportExit();
      if (exit) end(exit, now);
      exit = null;
    } else if (isVisible() && !isAway() && now - lastReturn >= INTEGRITY_MERGE_MS) {
      exitedAt = now;
      exitTimer = setTimeout(reportExit, INTEGRITY_MERGE_MS);
    }
  };

  const onPageHide = () => {
    isLeaving = true;
    forgetBlur();
    forgetExit();
  };
  /** Back from the back/forward cache: the time away is unknown, so everything starts over. */
  const onPageShow = () => {
    if (!isLeaving) return;
    isLeaving = false;
    absence = null;
    exit = null;
    seenAt = null;
    isAwayUnreported = !isHere();
    wasFullscreen = fullscreenState() === 'on';
  };

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('blur', onBlur);
  window.addEventListener('focus', onFocus);
  window.addEventListener('pointerdown', onInput, true);
  window.addEventListener('keydown', onInput, true);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
  const stopFullscreen = isStrict ? subscribeFullscreen(onFullscreen) : () => {};

  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('focus', onFocus);
    window.removeEventListener('pointerdown', onInput, true);
    window.removeEventListener('keydown', onInput, true);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
    stopFullscreen();
    // Paused or over: what happened before still counts, what follows doesn't.
    if (!isLeaving) {
      const now = Date.now();
      reportExit();
      if (exit) end(exit, now);
      if (absence) end(absence, now);
    }
    forgetBlur();
    forgetExit();
  };
}
