import { act } from '@testing-library/react';
import { vi } from 'vitest';

// Stand-ins for what jsdom has no answer to: whether the page is on screen and has the focus, and
// the Fullscreen API.

/** Leaves the page and comes back, as a browser reports it. Undo with vi.restoreAllMocks(). */
export function fakePresence() {
  let visibility: DocumentVisibilityState = 'visible';
  let focused = true;
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  const fire = (target: EventTarget, event: string) =>
    act(() => {
      target.dispatchEvent(new Event(event));
    });
  return {
    blur: () => {
      focused = false;
      fire(window, 'blur');
    },
    focus: () => {
      focused = true;
      fire(window, 'focus');
    },
    hide: () => {
      visibility = 'hidden';
      fire(document, 'visibilitychange');
    },
    show: () => {
      visibility = 'visible';
      fire(document, 'visibilitychange');
    },
    /** Without an event, such as before the page is watched. */
    set: (next: { visible?: boolean; focused?: boolean }) => {
      if (next.visible !== undefined) visibility = next.visible ? 'visible' : 'hidden';
      if (next.focused !== undefined) focused = next.focused;
    },
    pagehide: () => fire(window, 'pagehide'),
    pageshow: () => fire(window, 'pageshow'),
  };
}

type Answer = 'accept' | 'refuse' | 'never';

/** A Fullscreen API on the document. `remove()` when done. */
export function fakeFullscreen(answer: Answer = 'accept') {
  const state = { answer, element: null as Element | null };
  const changed = () => document.dispatchEvent(new Event('fullscreenchange'));
  const request = vi.fn(function (this: Element) {
    if (state.answer === 'refuse') return Promise.reject(new TypeError('Permissions check failed'));
    if (state.answer === 'never') return new Promise<void>(() => {});
    state.element = this;
    changed();
    return Promise.resolve();
  });
  const exit = vi.fn(() => {
    state.element = null;
    changed();
    return Promise.resolve();
  });
  const define = (target: object, name: string, descriptor: PropertyDescriptor) =>
    Object.defineProperty(target, name, { configurable: true, ...descriptor });
  define(document.documentElement, 'requestFullscreen', { value: request });
  define(document, 'exitFullscreen', { value: exit });
  define(document, 'fullscreenEnabled', { value: true });
  define(document, 'fullscreenElement', { get: () => state.element });
  return {
    request,
    exit,
    setAnswer: (next: Answer) => {
      state.answer = next;
    },
    isOn: () => state.element !== null,
    /** The student presses Esc. */
    leave: () =>
      act(() => {
        state.element = null;
        changed();
      }),
    remove: () => {
      Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
      for (const name of ['exitFullscreen', 'fullscreenEnabled', 'fullscreenElement']) {
        Reflect.deleteProperty(document, name);
      }
    },
  };
}
