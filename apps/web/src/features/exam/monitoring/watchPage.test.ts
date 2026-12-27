// @vitest-environment jsdom
import { INTEGRITY_MERGE_MS, WINDOW_BLUR_MIN_MS } from '@gradify/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeFullscreen, fakePresence } from '@/test/page';
import { enterFullscreen } from './fullscreen';
import { watchPage } from './watchPage';

const START = 1_765_000_000_000;
let page: ReturnType<typeof fakePresence>;
let stops: (() => void)[] = [];
const events: string[] = [];
const report = {
  record: (type: string, at: number) => events.push(`${type} @${at - START}`),
  finish: (type: string, at: number, ms: number) => events.push(`${type} @${at - START} +${ms}`),
};
function watch(isStrict = false) {
  const stop = watchPage(report, isStrict);
  stops.push(stop);
  return stop;
}
const wait = (ms: number) => vi.advanceTimersByTime(ms);
const take = () => events.splice(0);

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  page = fakePresence();
});
afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  events.length = 0;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('watchPage', () => {
  it('reports a hidden page at once and how long it lasted on return', () => {
    watch();
    page.hide();
    expect(take()).toEqual(['tab_hidden @0']);
    wait(4_000);
    page.show();
    expect(take()).toEqual(['tab_hidden @0 +4000']);
    wait(5_000);
    page.hide();
    expect(take()).toEqual(['tab_hidden @9000']);
  });

  it('reports a lost focus only after more than 2 s', () => {
    watch();
    page.blur();
    wait(WINDOW_BLUR_MIN_MS - 1);
    page.focus();
    wait(10_000);
    expect(take()).toEqual([]);

    page.blur();
    wait(WINDOW_BLUR_MIN_MS);
    expect(take()).toEqual([`window_blur @${WINDOW_BLUR_MIN_MS + 9_999}`]);
    wait(1_000);
    page.focus();
    expect(take()).toEqual([`window_blur @${WINDOW_BLUR_MIN_MS + 9_999} +3000`]);
  });

  it('reports a long blur on return when its timer never ran', () => {
    watch();
    page.blur();
    // The device slept: time passed, timers did not.
    vi.setSystemTime(START + 60_000);
    page.focus();
    expect(take()).toEqual(['window_blur @0', 'window_blur @0 +60000']);
  });

  it('ignores the focus moving inside the page', () => {
    watch();
    const input = document.body.appendChild(document.createElement('input'));
    input.focus();
    input.blur();
    wait(10_000);
    input.remove();
    expect(take()).toEqual([]);
  });

  it('counts one absence once: hidden wins over a waiting blur', () => {
    watch();
    page.blur();
    wait(50);
    page.hide();
    expect(take()).toEqual(['tab_hidden @50']);
    wait(5_000);
    // Visible again but still behind another window: not back yet.
    page.show();
    wait(5_000);
    page.hide();
    wait(1_000);
    page.show();
    expect(take()).toEqual([]);
    page.focus();
    expect(take()).toEqual(['tab_hidden @50 +11000']);
  });

  it('counts one absence once: hidden after the blur was reported', () => {
    watch();
    page.blur();
    wait(3_000);
    expect(take()).toEqual(['window_blur @0']);
    page.hide();
    wait(3_000);
    page.show();
    page.focus();
    expect(take()).toEqual(['window_blur @0 +6000']);
  });

  it('takes a tap as being back where the browser never says it has the focus', () => {
    watch();
    page.set({ focused: false });
    page.hide();
    wait(3_000);
    page.show();
    wait(20_000);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(take()).toEqual(['tab_hidden @0', 'tab_hidden @0 +3000']);
    page.hide();
    expect(take()).toEqual(['tab_hidden @23000']);
  });

  it('does not report a reload or a navigation, and starts over from the back/forward cache', () => {
    watch();
    page.blur();
    page.pagehide();
    page.hide();
    wait(10_000);
    expect(take()).toEqual([]);
    page.set({ visible: true, focused: true });
    page.pageshow();
    page.hide();
    expect(take()).toEqual(['tab_hidden @10000']);
  });

  it('closes an open absence when watching stops, and records nothing until the student is back', () => {
    const stop = watch();
    page.hide();
    wait(2_000);
    stop();
    expect(take()).toEqual(['tab_hidden @0', 'tab_hidden @0 +2000']);
    wait(60_000);
    // Resumed while still away.
    watch();
    page.show();
    page.hide();
    page.show();
    expect(take()).toEqual(['tab_hidden @62000', 'tab_hidden @62000 +0']);
  });

  it('does not count leaving during a pause, even when still away after it', () => {
    page.set({ visible: false, focused: false });
    watch();
    wait(60_000);
    page.show();
    page.hide();
    wait(1_000);
    page.show();
    page.focus();
    expect(take()).toEqual([]);
    page.hide();
    expect(take()).toEqual(['tab_hidden @61000']);
  });

  it('listens to nothing once stopped', () => {
    watch()();
    page.hide();
    page.blur();
    wait(10_000);
    expect(take()).toEqual([]);
  });

  describe('full screen', () => {
    let screen: ReturnType<typeof fakeFullscreen>;
    beforeEach(() => {
      screen = fakeFullscreen();
    });
    afterEach(() => screen.remove());

    it('reports leaving it after 1 s, and the time until it is back', () => {
      watch(true);
      // The first entry is not a violation.
      void enterFullscreen();
      screen.leave();
      expect(take()).toEqual([]);
      wait(INTEGRITY_MERGE_MS);
      expect(take()).toEqual(['fullscreen_exit @0']);
      wait(4_000);
      void enterFullscreen();
      expect(take()).toEqual(['fullscreen_exit @0 +5000']);
    });

    it('reports leaving it for less than 1 s too', () => {
      watch(true);
      void enterFullscreen();
      screen.leave();
      wait(300);
      void enterFullscreen();
      expect(take()).toEqual(['fullscreen_exit @0', 'fullscreen_exit @0 +300']);
    });

    it('counts one absence once: hidden wins over leaving full screen, before or after', () => {
      watch(true);
      void enterFullscreen();
      screen.leave();
      wait(INTEGRITY_MERGE_MS - 1);
      page.hide();
      wait(5_000);
      page.show();
      expect(take()).toEqual(['tab_hidden @999', 'tab_hidden @999 +5000']);

      wait(5_000);
      void enterFullscreen();
      page.hide();
      screen.leave();
      wait(5_000);
      page.show();
      expect(take()).toEqual(['tab_hidden @10999', 'tab_hidden @10999 +5000']);

      // Some browsers say so only after the return.
      void enterFullscreen();
      wait(5_000);
      page.hide();
      page.show();
      screen.leave();
      wait(5_000);
      expect(take()).toEqual(['tab_hidden @20999', 'tab_hidden @20999 +0']);
    });

    it('counts leaving full screen and losing the focus together once', () => {
      watch(true);
      void enterFullscreen();
      page.blur();
      wait(100);
      screen.leave();
      wait(10_000);
      page.hide();
      page.show();
      page.focus();
      expect(take()).toEqual(['fullscreen_exit @100']);
    });

    it('counts them once too when full screen ends just before the lost focus is reported', () => {
      watch(true);
      void enterFullscreen();
      page.blur();
      wait(WINDOW_BLUR_MIN_MS - 500);
      screen.leave();
      wait(10_000);
      page.focus();
      expect(take()).toEqual([`fullscreen_exit @${WINDOW_BLUR_MIN_MS - 500}`]);
    });

    it('ignores full screen outside Strict, and after the page is left', () => {
      watch(false);
      void enterFullscreen();
      screen.leave();
      wait(5_000);
      expect(take()).toEqual([]);
      watch(true);
      void enterFullscreen();
      screen.leave();
      page.pagehide();
      wait(5_000);
      expect(take()).toEqual([]);
    });
  });
});
