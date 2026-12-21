import { PRESENCE_GRACE_MS, PRESENCE_PERSIST_MS } from '@gradify/shared';
import { Logger } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { Presence } from './presence';

const SESSION = 'session-1';
const ANA = { participantId: 'ana', sessionId: SESSION };
const BEN = { participantId: 'ben', sessionId: SESSION };

describe('Presence', () => {
  let updateMany: jest.Mock;
  let presence: Presence;
  let changes: [string, string][];
  let logError: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = { participant: { updateMany } } as unknown as PrismaService;
    presence = new Presence(prisma);
    changes = [];
    presence.onChange((sessionId, participantId) => changes.push([sessionId, participantId]));
  });
  afterEach(() => {
    presence.stop();
    jest.useRealTimers();
    logError.mockRestore();
  });

  it('knows nobody at first, and runs no timer', () => {
    expect(presence.isConnected('ana')).toBe(false);
    expect(presence.isPersisting()).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('marks a participant connected on their first socket and tells the listeners', () => {
    presence.connect(ANA, 's1');

    expect(presence.isConnected('ana')).toBe(true);
    expect(changes).toEqual([[SESSION, 'ana']]);
  });

  it('does not report a second socket of a connected participant as a change', () => {
    presence.connect(ANA, 's1');
    presence.connect(ANA, 's2');

    expect(changes).toHaveLength(1);
  });

  it('keeps a participant connected while one of their two sockets is open', async () => {
    presence.connect(ANA, 's1');
    presence.connect(ANA, 's2');

    presence.disconnect('s1');
    await jest.advanceTimersByTimeAsync(PRESENCE_GRACE_MS * 2);

    expect(presence.isConnected('ana')).toBe(true);
    expect(changes).toHaveLength(1);
  });

  it('marks them disconnected 10 s after their last socket closes, and saves lastSeenAt', async () => {
    presence.connect(ANA, 's1');
    await jest.advanceTimersByTimeAsync(5_000);
    const leftAt = Date.now();
    presence.disconnect('s1');

    await jest.advanceTimersByTimeAsync(PRESENCE_GRACE_MS - 1);
    expect(presence.isConnected('ana')).toBe(true);
    expect(changes).toHaveLength(1);

    await jest.advanceTimersByTimeAsync(1);
    expect(presence.isConnected('ana')).toBe(false);
    expect(changes).toEqual([
      [SESSION, 'ana'],
      [SESSION, 'ana'],
    ]);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['ana'] } },
      data: { lastSeenAt: new Date(leftAt) },
    });
  });

  it('cancels the grace when they reconnect within it', async () => {
    presence.connect(ANA, 's1');
    presence.disconnect('s1');
    await jest.advanceTimersByTimeAsync(PRESENCE_GRACE_MS - 1_000);

    presence.connect(ANA, 's2');
    await jest.advanceTimersByTimeAsync(PRESENCE_GRACE_MS * 2);

    expect(presence.isConnected('ana')).toBe(true);
    // Still connected the whole time: no change reported for the reconnect.
    expect(changes).toHaveLength(1);
  });

  it('reports a reconnect after the grace as a change', async () => {
    presence.connect(ANA, 's1');
    presence.disconnect('s1');
    await jest.advanceTimersByTimeAsync(PRESENCE_GRACE_MS);

    presence.connect(ANA, 's2');

    expect(presence.isConnected('ana')).toBe(true);
    expect(changes).toHaveLength(3);
  });

  it('ignores a socket it never saw', () => {
    presence.disconnect('unknown');

    expect(changes).toEqual([]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('counts a student who just joined over REST as connected for the grace', async () => {
    presence.seen(BEN);

    expect(presence.isConnected('ben')).toBe(true);
    expect(changes).toEqual([]);

    await jest.advanceTimersByTimeAsync(PRESENCE_GRACE_MS);
    expect(presence.isConnected('ben')).toBe(false);
    expect(changes).toEqual([[SESSION, 'ben']]);
  });

  it('does not start a grace for a student seen over REST who has a socket open', async () => {
    presence.connect(BEN, 's1');
    presence.seen(BEN);

    await jest.advanceTimersByTimeAsync(PRESENCE_GRACE_MS * 2);

    expect(presence.isConnected('ben')).toBe(true);
  });

  it('saves lastSeenAt every 30 s, only while someone has a socket open', async () => {
    presence.connect(ANA, 's1');
    presence.connect(BEN, 's2');
    expect(presence.isPersisting()).toBe(true);

    await jest.advanceTimersByTimeAsync(PRESENCE_PERSIST_MS);
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenLastCalledWith({
      where: { id: { in: ['ana', 'ben'] } },
      data: { lastSeenAt: new Date(Date.now()) },
    });

    presence.disconnect('s1');
    presence.disconnect('s2');
    expect(presence.isPersisting()).toBe(false);

    await jest.advanceTimersByTimeAsync(PRESENCE_GRACE_MS);
    // Only the two grace expiries; then nothing at all keeps running.
    expect(updateMany).toHaveBeenCalledTimes(3);
    expect(jest.getTimerCount()).toBe(0);
    await jest.advanceTimersByTimeAsync(PRESENCE_PERSIST_MS * 3);
    expect(updateMany).toHaveBeenCalledTimes(3);
  });

  it('logs a failed save and keeps going', async () => {
    updateMany.mockRejectedValueOnce(new Error('db down'));
    presence.connect(ANA, 's1');

    await jest.advanceTimersByTimeAsync(PRESENCE_PERSIST_MS);

    expect(logError).toHaveBeenCalled();
    expect(presence.isConnected('ana')).toBe(true);
  });

  it('keeps going when a listener throws', () => {
    presence.onChange(() => {
      throw new Error('listener failed');
    });

    presence.connect(ANA, 's1');

    expect(presence.isConnected('ana')).toBe(true);
    expect(changes).toHaveLength(1);
    expect(logError).toHaveBeenCalled();
  });

  it('takes shorter timings from its options', async () => {
    presence.stop();
    const prisma = { participant: { updateMany } } as unknown as PrismaService;
    presence = new Presence(prisma, { graceMs: 100, persistMs: 1_000 });

    presence.connect(ANA, 's1');
    presence.disconnect('s1');
    await jest.advanceTimersByTimeAsync(100);

    expect(presence.isConnected('ana')).toBe(false);
  });

  it('clears every timer when stopped', () => {
    presence.connect(ANA, 's1');
    presence.connect(BEN, 's2');
    presence.disconnect('s2');

    presence.stop();

    expect(jest.getTimerCount()).toBe(0);
  });
});
