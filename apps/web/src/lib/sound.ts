// The one-minute chime (DESIGN-NOTES 8, ARCHITECTURE The clock). Browsers block audio until the
// page gets a tap or key press, so the Start exam click unlocks it; after a refresh the first
// tap or key does. Until then the visual warning still shows.

export const ONE_MINUTE_SOUND = '/sounds/one-minute.mp3';
/** "1" when the student muted the chime. Kept per browser. */
const MUTE_KEY = 'gr_mute';

let audio: HTMLAudioElement | null = null;
let unlocked = false;
const muteListeners = new Set<() => void>();

function chime(): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  if (!audio) {
    audio = new Audio(ONE_MINUTE_SOUND);
    audio.preload = 'auto';
  }
  return audio;
}

/** A silent play and pause inside a user gesture, so a later play is allowed. Once. */
export function unlock() {
  if (unlocked) return;
  const sound = chime();
  if (!sound) return;
  unlocked = true;
  sound.muted = true;
  const done = () => {
    sound.pause();
    sound.currentTime = 0;
    sound.muted = false;
  };
  try {
    void Promise.resolve(sound.play()).then(done, () => {
      sound.muted = false;
      // Still blocked: try again on the next gesture.
      unlocked = false;
    });
  } catch {
    sound.muted = false;
    unlocked = false;
  }
}

/** Unlocks on the first pointerdown or keydown. Returns the way to stop listening. */
export function unlockOnFirstGesture(): () => void {
  if (typeof window === 'undefined') return () => {};
  const onGesture = () => {
    stop();
    unlock();
  };
  const stop = () => {
    window.removeEventListener('pointerdown', onGesture, true);
    window.removeEventListener('keydown', onGesture, true);
  };
  window.addEventListener('pointerdown', onGesture, true);
  window.addEventListener('keydown', onGesture, true);
  return stop;
}

export function isMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setMuted(muted: boolean) {
  try {
    if (muted) window.localStorage.setItem(MUTE_KEY, '1');
    else window.localStorage.removeItem(MUTE_KEY);
  } catch {
    // Blocked storage: the choice can't be kept, and the chime stays on.
  }
  for (const listener of muteListeners) listener();
}

/** For useSyncExternalStore. */
export function subscribeMuted(listener: () => void): () => void {
  muteListeners.add(listener);
  return () => muteListeners.delete(listener);
}

/** Plays the chime unless muted. True when it tried to play. */
export function playOneMinute(): boolean {
  if (isMuted()) return false;
  const sound = chime();
  if (!sound) return false;
  sound.currentTime = 0;
  try {
    void Promise.resolve(sound.play()).catch(() => {
      // Blocked (no gesture yet): the pill and the toast still warn.
    });
  } catch {
    return false;
  }
  return true;
}

/** Forgets the audio element, for tests. */
export function resetSound() {
  audio = null;
  unlocked = false;
}
