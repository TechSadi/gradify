// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isMuted,
  ONE_MINUTE_SOUND,
  playOneMinute,
  resetSound,
  setMuted,
  subscribeMuted,
  unlock,
  unlockOnFirstGesture,
} from './sound';

class FakeAudio {
  static made: FakeAudio[] = [];
  src: string;
  preload = '';
  muted = false;
  currentTime = 3;
  play = vi.fn(() => Promise.resolve());
  pause = vi.fn();
  constructor(src: string) {
    this.src = src;
    FakeAudio.made.push(this);
  }
}

beforeEach(() => {
  FakeAudio.made = [];
  vi.stubGlobal('Audio', FakeAudio);
  resetSound();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('sound', () => {
  it('unlocks with a silent play and pause of the preloaded chime', async () => {
    unlock();
    const audio = FakeAudio.made[0];
    expect(audio?.src).toBe(ONE_MINUTE_SOUND);
    expect(ONE_MINUTE_SOUND).toBe('/sounds/one-minute.mp3');
    expect(audio?.preload).toBe('auto');
    expect(audio?.muted).toBe(true);
    expect(audio?.play).toHaveBeenCalledTimes(1);
    await flush();
    expect(audio?.pause).toHaveBeenCalledTimes(1);
    expect(audio?.currentTime).toBe(0);
    expect(audio?.muted).toBe(false);

    // Once is enough.
    unlock();
    expect(FakeAudio.made).toHaveLength(1);
    expect(audio?.play).toHaveBeenCalledTimes(1);
  });

  it('plays the chime once per call, from the start', () => {
    unlock();
    const audio = FakeAudio.made[0];
    audio?.play.mockClear();
    audio!.currentTime = 2;

    expect(playOneMinute()).toBe(true);
    expect(audio?.currentTime).toBe(0);
    expect(audio?.play).toHaveBeenCalledTimes(1);
  });

  it('skips the chime when muted, and remembers the choice in localStorage', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeMuted(listener);
    expect(isMuted()).toBe(false);

    setMuted(true);
    expect(isMuted()).toBe(true);
    expect(localStorage.getItem('gr_mute')).toBe('1');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(playOneMinute()).toBe(false);
    expect(FakeAudio.made.every((audio) => audio.play.mock.calls.length === 0)).toBe(true);

    setMuted(false);
    expect(localStorage.getItem('gr_mute')).toBeNull();
    expect(isMuted()).toBe(false);
    unsubscribe();
    setMuted(true);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('does not throw when the browser blocks the chime', async () => {
    unlock();
    const audio = FakeAudio.made[0];
    audio?.play.mockReturnValue(Promise.reject(new Error('NotAllowedError')));
    expect(() => playOneMinute()).not.toThrow();
    await flush();
  });

  it('unlocks on the first tap or key after a refresh, then stops listening', () => {
    const stop = unlockOnFirstGesture();
    expect(FakeAudio.made).toHaveLength(0);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    expect(FakeAudio.made).toHaveLength(1);
    window.dispatchEvent(new Event('pointerdown'));
    expect(FakeAudio.made[0]?.play).toHaveBeenCalledTimes(1);
    stop();
  });
});
