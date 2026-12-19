import { CLIENT_EVENTS, CLOCK_PING_INTERVAL_MS } from '@gradify/shared';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { AppSocket } from '@/lib/socket';

// The server owns time (docs/ARCHITECTURE.md, The clock). The page keeps how far the server's
// clock is from this device's, and counts down to the server's deadline with it. Only the timer
// pill subscribes, so nothing else re-renders every second.

const SAMPLES = 3;

export interface ServerClock {
  /** Server time now, in epoch ms. */
  now(): number;
  /** Server minus device time, in ms: the median of the last 3 samples. */
  offset(): number;
  /**
   * A server time reading. With the ping's send time, the server is taken to have read its clock
   * halfway through the round trip; without it (REST and ack payloads), on arrival.
   */
  sample(serverNow: number, sentAt?: number, receivedAt?: number): void;
  /**
   * Calls `listener` each time the whole seconds left before `deadlineAt` change, and when the
   * offset changes. Returns the way to stop.
   */
  subscribeTicks(deadlineAt: number, listener: () => void): () => void;
}

const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};
const mod = (value: number, by: number) => ((value % by) + by) % by;

export function createServerClock(): ServerClock {
  const offsets: number[] = [];
  let offset = 0;
  const listeners = new Set<() => void>();

  const now = () => Date.now() + offset;

  return {
    now,
    offset: () => offset,
    sample(serverNow, sentAt, receivedAt = Date.now()) {
      const readAt = sentAt === undefined ? receivedAt : (sentAt + receivedAt) / 2;
      offsets.push(serverNow - readAt);
      if (offsets.length > SAMPLES) offsets.shift();
      const next = median(offsets);
      if (next === offset) return;
      offset = next;
      for (const listener of listeners) listener();
    },
    subscribeTicks(deadlineAt, listener) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      // setTimeout, not animation frames, so a background tab keeps time.
      const schedule = () => {
        const delay = mod(deadlineAt - now(), 1_000) || 1_000;
        timer = setTimeout(() => {
          listener();
          schedule();
        }, delay);
      };
      // An offset change moves the boundaries too.
      const onOffset = () => {
        clearTimeout(timer);
        listener();
        schedule();
      };
      listeners.add(onOffset);
      schedule();
      return () => {
        listeners.delete(onOffset);
        clearTimeout(timer);
      };
    },
  };
}

/** The page's clock. */
export const serverClock = createServerClock();

/** Whole seconds left before a server deadline, never below 0. */
export const secondsLeft = (deadlineAt: number, serverNow: number) =>
  Math.max(0, Math.ceil((deadlineAt - serverNow) / 1_000));

/** Seconds left, re-rendering only when they change. For TimerPill only. */
export function useTimeLeft(deadlineAt: number | null, clock: ServerClock = serverClock) {
  const subscribe = useCallback(
    (onChange: () => void) =>
      deadlineAt === null ? () => {} : clock.subscribeTicks(deadlineAt, onChange),
    [clock, deadlineAt],
  );
  const read = () => (deadlineAt === null ? null : secondsLeft(deadlineAt, clock.now()));
  return useSyncExternalStore(subscribe, read, () => null);
}

/** clock:ping on every (re)connect and every 60 s while connected. Returns the way to stop. */
export function startClockSync(app: AppSocket, clock: ServerClock = serverClock): () => void {
  let stopped = false;
  const ping = () => {
    const sentAt = Date.now();
    app.emitWithAck(CLIENT_EVENTS.CLOCK_PING, { clientSentAt: sentAt }).then(
      (ack) => {
        if (!stopped && ack.ok) clock.sample(ack.data.serverNow, sentAt, Date.now());
      },
      () => {
        // Lost: the next ping tries again.
      },
    );
  };
  app.socket.on('connect', ping);
  if (app.socket.connected) ping();
  const interval = setInterval(() => {
    if (app.socket.connected) ping();
  }, CLOCK_PING_INTERVAL_MS);
  return () => {
    stopped = true;
    app.socket.off('connect', ping);
    clearInterval(interval);
  };
}

/** startClockSync for the life of a component. */
export function useClockSync(app: AppSocket | null, clock: ServerClock = serverClock) {
  useEffect(() => (app ? startClockSync(app, clock) : undefined), [app, clock]);
}
