// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSocket } from './socket';
import { RESTART_QUIET_MS, useConnection } from './useConnection';

function fakeApp(connected = false) {
  const handlers = new Map<string, Set<() => void>>();
  const socket = {
    connected,
    on: (event: string, fn: () => void) => {
      handlers.set(event, (handlers.get(event) ?? new Set()).add(fn));
    },
    off: (event: string, fn: () => void) => {
      handlers.get(event)?.delete(fn);
    },
  };
  const reconnectNow = vi.fn();
  const fire = (event: string) => act(() => handlers.get(event)?.forEach((fn) => fn()));
  return {
    app: { socket, reconnectNow } as unknown as AppSocket,
    reconnectNow,
    listeners: () => [...handlers.values()].reduce((sum, set) => sum + set.size, 0),
    connect: () => {
      socket.connected = true;
      fire('connect');
    },
    disconnect: () => {
      socket.connected = false;
      fire('disconnect');
    },
    restart: () => fire('server:restarting'),
  };
}

const setVisibility = (state: DocumentVisibilityState) => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('useConnection', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('follows the socket, one that was already connected included', () => {
    const fake = fakeApp(true);
    const { result } = renderHook(() => useConnection(fake.app));
    expect(result.current).toMatchObject({ connected: true, restarting: false });
    fake.disconnect();
    expect(result.current.connected).toBe(false);
    fake.connect();
    expect(result.current.connected).toBe(true);
  });

  it('works without a socket yet', () => {
    const { result } = renderHook(() => useConnection(null));
    expect(result.current).toMatchObject({ connected: false, restarting: false });
    expect(() => result.current.retryNow()).not.toThrow();
  });

  it('is restarting from server:restarting until the next connection', () => {
    const fake = fakeApp(true);
    const { result } = renderHook(() => useConnection(fake.app));
    fake.restart();
    expect(result.current).toMatchObject({ connected: true, restarting: true });
    fake.disconnect();
    expect(result.current).toMatchObject({ connected: false, restarting: true });
    fake.connect();
    expect(result.current).toMatchObject({ connected: true, restarting: false });
    // A drop after that is a normal one.
    fake.disconnect();
    expect(result.current.restarting).toBe(false);
  });

  it('gives up on the quiet state after 90 s', () => {
    expect(RESTART_QUIET_MS).toBe(90_000);
    const fake = fakeApp(true);
    const { result } = renderHook(() => useConnection(fake.app));
    fake.restart();
    fake.disconnect();
    act(() => vi.advanceTimersByTime(89_999));
    expect(result.current.restarting).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toMatchObject({ connected: false, restarting: false });
  });

  it('counts the 90 s of a second restart from its own event', () => {
    const fake = fakeApp(true);
    const { result } = renderHook(() => useConnection(fake.app));
    fake.restart();
    act(() => vi.advanceTimersByTime(60_000));
    fake.connect();
    fake.restart();
    act(() => vi.advanceTimersByTime(60_000));
    expect(result.current.restarting).toBe(true);
  });

  it('retries at once on retryNow, online and when the page is visible again', () => {
    const fake = fakeApp();
    const { result } = renderHook(() => useConnection(fake.app));
    result.current.retryNow();
    expect(fake.reconnectNow).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('online'));
    expect(fake.reconnectNow).toHaveBeenCalledTimes(2);
    setVisibility('hidden');
    expect(fake.reconnectNow).toHaveBeenCalledTimes(2);
    setVisibility('visible');
    expect(fake.reconnectNow).toHaveBeenCalledTimes(3);
  });

  it('leaves a working connection alone', () => {
    const fake = fakeApp(true);
    const { result } = renderHook(() => useConnection(fake.app));
    result.current.retryNow();
    window.dispatchEvent(new Event('online'));
    setVisibility('visible');
    expect(fake.reconnectNow).not.toHaveBeenCalled();
  });

  it('cleans up everything', () => {
    const fake = fakeApp(true);
    const { unmount } = renderHook(() => useConnection(fake.app));
    fake.restart();
    fake.disconnect();
    unmount();
    expect(fake.listeners()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    window.dispatchEvent(new Event('online'));
    setVisibility('visible');
    expect(fake.reconnectNow).not.toHaveBeenCalled();
  });

  it('forgets the restart of a socket that was replaced', () => {
    const first = fakeApp(true);
    const second = fakeApp(true);
    const { result, rerender } = renderHook(({ app }) => useConnection(app), {
      initialProps: { app: first.app },
    });
    first.restart();
    rerender({ app: second.app });
    expect(result.current).toMatchObject({ connected: true, restarting: false });
    expect(first.listeners()).toBe(0);
  });
});
