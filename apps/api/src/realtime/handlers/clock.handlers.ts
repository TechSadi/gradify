import { defineHandler, type SocketHandler } from '../handler';

/** Any socket may ask the server's time; the client keeps the median offset of 3 pings. */
export function clockHandlers(now: () => number = Date.now): SocketHandler[] {
  return [
    defineHandler('clock:ping', { kinds: ['teacher', 'student'] }, async () => ({
      serverNow: now(),
    })),
  ] as SocketHandler[];
}
