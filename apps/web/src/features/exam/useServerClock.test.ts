// @vitest-environment jsdom
import { CLOCK_PING_INTERVAL_MS, MAX_TIMEOUT_MS } from '@gradify/shared';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSocket } from '@/lib/socket';
import { createServerClock, runAtServerTime, startClockSync, useTimeLeft } from './useServerClock';

const START = 1_765_000_000_000;

beforeEach(() => {
  vi.useFakeTimers({ now: START });
});
afterEach(() => {
  vi.useRealTimers();
});

/** A stand-in for lib/socket's AppSocket: records emits, lets the test fire events. */
function fakeSocket(connected = true) {
  const listeners = new Map<string, Set<() => void>>();
  const sent: { event: string; payload: unknown; resolve: (ack: unknown) => void }[] = [];
  const socket = {
    connected,
    on: (event: string, fn: () => void) => {
      listeners.set(event, (listeners.get(event) ?? new Set()).add(fn));
    },
    off: (event: string, fn: () => void) => listeners.get(event)?.delete(fn),
  };
  const app = {
    socket,
    emitWithAck: vi.fn(
      (event: string, payload: unknown) =>
        new Promise((resolve) => sent.push({ event, payload, resolve })),
    ),
    close: vi.fn(),
  };
  return {
    app: app as unknown as AppSocket,
    socket,
    sent,
    fire: (event: string) => listeners.get(event)?.forEach((fn) => fn()),
  };
}

describe('createServerClock', () => {
  it('starts with no offset', () => {
    const clock = createServerClock();
    expect(clock.offset()).toBe(0);
    expect(clock.now()).toBe(START);
  });

  it('keeps the median of the last 3 offsets', () => {
    const clock = createServerClock();
    clock.sample(START + 5_000);
    expect(clock.offset()).toBe(5_000);
    clock.sample(START + 1_000);
    clock.sample(START + 9_000);
    expect(clock.offset()).toBe(5_000);
    // The first sample drops out: median of 1000, 9000, 2000.
    clock.sample(START + 2_000);
    expect(clock.offset()).toBe(2_000);
    expect(clock.now()).toBe(START + 2_000);
  });

  it('uses the round-trip midpoint for a ping', () => {
    const clock = createServerClock();
    // Sent at START, answered 200 ms later; the server read its clock in the middle.
    clock.sample(START + 3_100, START, START + 200);
    expect(clock.offset()).toBe(3_000);
  });

  it('ticks on the boundary where the seconds left change', () => {
    const clock = createServerClock();
    const tick = vi.fn();
    // Deadline 400 ms past a whole second: the display changes at …400.
    const stop = clock.subscribeTicks(START + 10_400, tick);

    vi.advanceTimersByTime(399);
    expect(tick).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(tick).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1_000);
    expect(tick).toHaveBeenCalledTimes(2);

    stop();
    vi.advanceTimersByTime(5_000);
    expect(tick).toHaveBeenCalledTimes(2);
  });

  it('tells subscribers when the offset changes', () => {
    const clock = createServerClock();
    const tick = vi.fn();
    clock.subscribeTicks(START + 60_000, tick);
    clock.sample(START + 2_000);
    expect(tick).toHaveBeenCalledTimes(1);
  });
});

describe('useTimeLeft', () => {
  it('counts down in whole seconds from server time', () => {
    const clock = createServerClock();
    clock.sample(START + 10_000);
    // 75.5 s left on the server's clock.
    const { result } = renderHook(() => useTimeLeft(START + 85_500, clock));
    expect(result.current).toBe(76);

    act(() => void vi.advanceTimersByTime(500));
    expect(result.current).toBe(75);
    act(() => void vi.advanceTimersByTime(75_000));
    expect(result.current).toBe(0);
    act(() => void vi.advanceTimersByTime(5_000));
    expect(result.current).toBe(0);
  });

  it('is null without a deadline', () => {
    const { result } = renderHook(() => useTimeLeft(null, createServerClock()));
    expect(result.current).toBeNull();
  });
});

describe('startClockSync', () => {
  it('pings on connect and every 60 s, and feeds the clock', async () => {
    const clock = createServerClock();
    const { app, sent, socket, fire } = fakeSocket(true);
    const stop = startClockSync(app, clock);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ event: 'clock:ping', payload: { clientSentAt: START } });
    await vi.advanceTimersByTimeAsync(100);
    sent[0]?.resolve({ ok: true, data: { serverNow: START + 4_050 } });
    await vi.advanceTimersByTimeAsync(0);
    expect(clock.offset()).toBe(4_000);

    await vi.advanceTimersByTimeAsync(CLOCK_PING_INTERVAL_MS - 100);
    expect(sent).toHaveLength(2);

    // No pings while disconnected; one as soon as it is back.
    socket.connected = false;
    await vi.advanceTimersByTimeAsync(CLOCK_PING_INTERVAL_MS);
    expect(sent).toHaveLength(2);
    socket.connected = true;
    fire('connect');
    expect(sent).toHaveLength(3);

    stop();
    fire('connect');
    await vi.advanceTimersByTimeAsync(CLOCK_PING_INTERVAL_MS * 2);
    expect(sent).toHaveLength(3);
  });

  it('ignores a refused or lost ping', async () => {
    const clock = createServerClock();
    const { app, sent } = fakeSocket(true);
    startClockSync(app, clock);
    sent[0]?.resolve({ ok: false, error: { code: 'RATE_LIMITED', message: 'Wait' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(clock.offset()).toBe(0);
  });
});

describe('runAtServerTime', () => {
  it('waits for the server clock, then runs once at its time, not the device’s', async () => {
    const clock = createServerClock();
    const run = vi.fn();
    runAtServerTime(START + 10_000, run, clock);
    // Without a reading of the server's clock, nothing runs.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(run).not.toHaveBeenCalled();

    clock.sample(Date.now() - 15_000);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);
    clock.sample(Date.now());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('is timed again when a reading moves the clock', async () => {
    const clock = createServerClock();
    const run = vi.fn();
    clock.sample(START);
    runAtServerTime(START + 60_000, run, clock);
    clock.sample(START + 50_000);
    clock.sample(START + 50_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('waits past the longest timeout, and stops', async () => {
    const clock = createServerClock();
    clock.sample(START);
    const run = vi.fn();
    const stopped = vi.fn();
    runAtServerTime(START + MAX_TIMEOUT_MS + 5_000, run, clock);
    const stop = runAtServerTime(START + 1_000, stopped, clock);
    stop();
    await vi.advanceTimersByTimeAsync(MAX_TIMEOUT_MS);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(stopped).not.toHaveBeenCalled();
  });
});
