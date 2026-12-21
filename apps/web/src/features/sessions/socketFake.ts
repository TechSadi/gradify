import { act } from '@testing-library/react';
import { vi } from 'vitest';

// For the tests: a stand-in for createSocket({ kind: 'teacher' }). The test connects it and sends
// server events by hand.

export function fakeTeacherSocket() {
  const handlers = new Map<string, Set<(...args: unknown[]) => void>>();
  const socket = {
    connected: false,
    on(event: string, handler: (...args: unknown[]) => void) {
      handlers.set(event, (handlers.get(event) ?? new Set()).add(handler));
      return socket;
    },
    off(event: string, handler: (...args: unknown[]) => void) {
      handlers.get(event)?.delete(handler);
      return socket;
    },
  };
  const emitWithAck = vi.fn(async () => ({ ok: true, data: {} }));
  const close = vi.fn();
  const fire = async (event: string, ...args: unknown[]) => {
    await act(async () => {
      for (const handler of handlers.get(event) ?? []) handler(...args);
    });
  };
  return {
    app: { socket, emitWithAck, close },
    close,
    listeners: (event: string) => handlers.get(event)?.size ?? 0,
    connect: () => {
      socket.connected = true;
      return fire('connect');
    },
    disconnect: () => {
      socket.connected = false;
      return fire('disconnect', 'transport close');
    },
    send: (event: string, payload: unknown) => fire(event, payload),
  };
}
