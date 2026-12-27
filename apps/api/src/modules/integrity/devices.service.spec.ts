import { Logger } from '@nestjs/common';
import type { SocketHub } from '../../realtime/socketHub';
import type { AppSocket } from '../../realtime/types';
import { DevicesService } from './devices.service';
import type { IntegrityService } from './integrity.service';

const CONFIRM_MS = 60_000;
const ENV = { TRUST_PROXY_HOPS: 1, IP_HASH_SECRET: 'i'.repeat(32) };

function socketOf(id: string, ip: string, userAgent = 'Phone'): AppSocket {
  return {
    id,
    connected: true,
    data: { kind: 'student', participantId: 'p1', sessionId: 's1' },
    handshake: {
      address: '10.0.0.1',
      headers: { 'user-agent': userAgent, 'x-forwarded-for': ip },
    },
  } as unknown as AppSocket;
}

describe('DevicesService', () => {
  const phone = () => socketOf('a', '203.0.113.1');
  let monitoring: 'standard' | 'strict';
  let recordDevices: jest.Mock;
  let monitoredAttempt: jest.Mock;
  let replaceOlderSockets: jest.Mock;
  let logError: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    monitoring = 'standard';
    recordDevices = jest.fn(async () => 'recorded');
    monitoredAttempt = jest.fn(async () => ({ id: 'at1', settings: { monitoring } }));
    replaceOlderSockets = jest.fn();
    logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    logError.mockRestore();
    jest.useRealTimers();
  });

  const service = (...others: AppSocket[]) =>
    new DevicesService(
      { recordDevices, monitoredAttempt } as unknown as IntegrityService,
      { otherSockets: () => others, replaceOlderSockets } as unknown as SocketHub,
      ENV,
    );
  const settle = () => jest.advanceTimersByTimeAsync(0);

  it('reads nothing for the only socket', async () => {
    service().check(phone());
    await settle();

    expect(monitoredAttempt).not.toHaveBeenCalled();
  });

  it('logs another browser at once, with the same hash in either order and no raw value', async () => {
    const laptop = socketOf('b', '203.0.113.2', 'Laptop');
    service(phone()).check(laptop);
    service(laptop).check(phone());
    await settle();

    const calls = recordDevices.mock.calls as [unknown, string, string][];
    expect(calls.map(([, difference]) => difference)).toEqual(['user_agent', 'user_agent']);
    const [first, second] = calls.map(([, , hash]) => hash);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(second).toBe(first);
  });

  it('waits a minute when only the IP differs, once per pair', async () => {
    const devices = service(phone());
    const other = socketOf('b', '203.0.113.2');
    devices.check(other);
    devices.check(other);
    await jest.advanceTimersByTimeAsync(CONFIRM_MS - 1);
    expect(recordDevices).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    expect(recordDevices).toHaveBeenCalledTimes(1);
  });

  it('does not log a phone that changed network, once its old socket closes', async () => {
    const old = phone();
    const devices = service(old);
    devices.check(socketOf('b', '203.0.113.2'));
    await jest.advanceTimersByTimeAsync(CONFIRM_MS / 2);

    devices.disconnected(old);
    await jest.advanceTimersByTimeAsync(CONFIRM_MS);

    expect(recordDevices).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('does not take a made-up X-Forwarded-For entry for another network', async () => {
    service(phone()).check(socketOf('b', '9.9.9.9, 203.0.113.1'));
    await settle();

    expect(monitoredAttempt).toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('counts one hop less in production, where sockets skip the web app’s proxy', async () => {
    const devices = new DevicesService(
      { recordDevices, monitoredAttempt } as unknown as IntegrityService,
      {
        otherSockets: () => [socketOf('a', '9.9.9.9, 203.0.113.1')],
        replaceOlderSockets,
      } as unknown as SocketHub,
      { ...ENV, TRUST_PROXY_HOPS: 2, PROXY_SECRET: 'p'.repeat(32) },
    );
    // Both claim to be 9.9.9.9; the API's own proxy saw two addresses.
    devices.check(socketOf('b', '9.9.9.9, 203.0.113.2'));
    await jest.advanceTimersByTimeAsync(CONFIRM_MS);

    expect(recordDevices).toHaveBeenCalledTimes(1);
  });

  it('looks again later when the exam is paused', async () => {
    recordDevices.mockResolvedValueOnce('paused');
    service(phone()).check(socketOf('b', '203.0.113.1', 'Laptop'));
    await jest.advanceTimersByTimeAsync(CONFIRM_MS);

    expect(recordDevices).toHaveBeenCalledTimes(2);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('in Strict replaces older sockets and does not log an IP difference', async () => {
    monitoring = 'strict';
    const newest = socketOf('b', '203.0.113.2');
    service(phone()).check(newest);
    await jest.advanceTimersByTimeAsync(CONFIRM_MS);

    expect(replaceOlderSockets).toHaveBeenCalledWith(newest);
    expect(recordDevices).not.toHaveBeenCalled();
  });

  it('logs an error instead of throwing', async () => {
    monitoredAttempt.mockRejectedValue(new Error('database down'));

    service(phone()).check(socketOf('b', '203.0.113.2'));
    await settle();

    expect(logError).toHaveBeenCalledTimes(1);
  });

  it('stop waits for running work, clears the timers and takes no more', async () => {
    const devices = service(phone());
    devices.check(socketOf('b', '203.0.113.2'));
    await settle();
    expect(jest.getTimerCount()).toBe(1);
    let finish = (_: null) => undefined as void;
    monitoredAttempt.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    devices.check(socketOf('c', '203.0.113.3'));

    let stopped = false;
    const stopping = devices.stop().then(() => (stopped = true));
    await settle();
    expect(stopped).toBe(false);
    finish(null);
    await stopping;

    devices.check(socketOf('d', '203.0.113.4'));
    expect(monitoredAttempt).toHaveBeenCalledTimes(2);
    expect(jest.getTimerCount()).toBe(0);
  });
});
