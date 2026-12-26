'use client';

import { useCallback, useState, useSyncExternalStore } from 'react';
import {
  enterFullscreen,
  type FullscreenState,
  fullscreenState,
  isFullscreenSupported,
  subscribeFullscreen,
} from './fullscreen';

const noSubscription = () => () => {};
const off = (): FullscreenState => 'off';

/**
 * Whether a Strict exam still has to go full screen. A browser that can't, or that refuses after
 * the student asked, never keeps them out: the exam goes on without it.
 */
export function useFullscreen(isRequired: boolean) {
  const state = useSyncExternalStore(
    isRequired ? subscribeFullscreen : noSubscription,
    isRequired ? fullscreenState : off,
    off,
  );
  const [isSupported] = useState(() => isRequired && isFullscreenSupported());
  const [isRefused, setRefused] = useState(false);
  /** Asked from the overlay, which stays until the browser answers. */
  const [isAsking, setAsking] = useState(false);
  const [hasEntered, setHasEntered] = useState(false);
  if (state === 'on' && !hasEntered) setHasEntered(true);

  /** Call it directly inside a click. */
  const enter = useCallback(() => {
    setAsking(true);
    void enterFullscreen().then((entered) => {
      setAsking(false);
      if (!entered) setRefused(true);
    });
  }, []);

  const isUnavailable = isRequired && (!isSupported || isRefused);
  return {
    /** The exam waits for the student to go full screen. */
    // The Start click may still be waiting for the browser: no overlay for that moment.
    isNeeded:
      isRequired && !isUnavailable && (state === 'off' || (state === 'entering' && isAsking)),
    /** Strict, and this browser can't. */
    isUnavailable,
    isAsking,
    /** The page was in full screen before: the student left it. */
    hasEntered,
    enter,
  };
}
