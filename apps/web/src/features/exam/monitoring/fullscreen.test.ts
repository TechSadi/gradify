// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeFullscreen } from '@/test/page';
import {
  enterFullscreen,
  exitFullscreen,
  fullscreenState,
  isFullscreenSupported,
  subscribeFullscreen,
} from './fullscreen';

let undo = () => {};
afterEach(() => {
  undo();
  undo = () => {};
  vi.useRealTimers();
});
function fake(answer?: Parameters<typeof fakeFullscreen>[0]) {
  const api = fakeFullscreen(answer);
  undo = api.remove;
  return api;
}

describe('fullscreen', () => {
  it('is unsupported without the API, and entering says no', async () => {
    expect(isFullscreenSupported()).toBe(false);
    expect(await enterFullscreen()).toBe(false);
    expect(fullscreenState()).toBe('off');
    exitFullscreen();
  });

  it('asks for the whole document inside the call, so dialogs and toasts stay visible', async () => {
    const api = fake();
    const onChange = vi.fn();
    const stop = subscribeFullscreen(onChange);
    const asked = enterFullscreen();
    expect(api.request.mock.contexts[0]).toBe(document.documentElement);
    expect(await asked).toBe(true);
    expect(fullscreenState()).toBe('on');
    expect(onChange).toHaveBeenCalled();
    exitFullscreen();
    expect(fullscreenState()).toBe('off');
    stop();
  });

  it('says no when the browser refuses', async () => {
    fake('refuse');
    const asked = enterFullscreen();
    expect(fullscreenState()).toBe('entering');
    expect(await asked).toBe(false);
    expect(fullscreenState()).toBe('off');
  });

  it('gives up on a browser that never answers', async () => {
    vi.useFakeTimers();
    fake('never');
    const asked = enterFullscreen();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await asked).toBe(false);
  });

  it('leaves again when the exam was called off meanwhile', async () => {
    vi.useFakeTimers();
    const api = fake('never');
    const asked = enterFullscreen();
    exitFullscreen();
    api.setAnswer('accept');
    api.request.call(document.documentElement);
    expect(await asked).toBe(true);
    expect(api.exit).toHaveBeenCalledTimes(1);
    expect(fullscreenState()).toBe('off');
  });

  it('uses the webkit names, which give no promise', async () => {
    let element: Element | null = null;
    const changed = () => document.dispatchEvent(new Event('webkitfullscreenchange'));
    const define = (target: object, name: string, value: PropertyDescriptor) =>
      Object.defineProperty(target, name, { configurable: true, ...value });
    define(document.documentElement, 'webkitRequestFullscreen', {
      value: () => {
        element = document.documentElement;
        changed();
      },
    });
    define(document, 'webkitExitFullscreen', {
      value: () => {
        element = null;
        changed();
      },
    });
    define(document, 'webkitFullscreenElement', { get: () => element });
    undo = () => {
      Reflect.deleteProperty(document.documentElement, 'webkitRequestFullscreen');
      Reflect.deleteProperty(document, 'webkitExitFullscreen');
      Reflect.deleteProperty(document, 'webkitFullscreenElement');
    };
    expect(isFullscreenSupported()).toBe(true);
    expect(await enterFullscreen()).toBe(true);
    exitFullscreen();
    expect(fullscreenState()).toBe('off');
  });
});
