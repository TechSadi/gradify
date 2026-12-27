import { createHmac } from 'node:crypto';
import { MULTIPLE_DEVICES_CONFIRM_MS } from '@gradify/shared';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ENV, type Env } from '../../config/env';
import { clientIp } from '../../lib/clientIp';
import { reportError } from '../../lib/sentry';
import { SocketHub } from '../../realtime/socketHub';
import type { AppSocket } from '../../realtime/types';
import {
  type DeviceDifference,
  IntegrityService,
  type MonitoredAttempt,
} from './integrity.service';

/** Options, a provider so integration tests can shorten the wait. */
export const DEVICES_OPTIONS = Symbol('DEVICES_OPTIONS');
export interface DevicesOptions {
  /** How long two sockets that differ only in IP must both stay open to be two devices. */
  confirmMs?: number;
}

/**
 * Several devices in one attempt (docs/ARCHITECTURE.md, Monitoring), seen from the participant's
 * open sockets. Another browser is logged at once. Only another IP address is often one phone
 * changing network while its old socket lingers, so it is logged when both are still open after
 * a minute. In Strict only the newest connection stays, whatever the device.
 */
@Injectable()
export class DevicesService {
  private readonly logger = new Logger('Devices');
  private readonly confirmMs: number;
  /** Pairs of sockets waiting to be looked at again, by socket ids. */
  private readonly waiting = new Map<string, { timer: NodeJS.Timeout; sockets: AppSocket[] }>();
  private readonly running = new Set<Promise<void>>();
  private stopped = false;

  constructor(
    private readonly integrity: IntegrityService,
    private readonly hub: SocketHub,
    @Inject(ENV)
    private readonly env: Pick<Env, 'TRUST_PROXY_HOPS' | 'PROXY_SECRET' | 'IP_HASH_SECRET'>,
    @Optional() @Inject(DEVICES_OPTIONS) options: DevicesOptions = {},
  ) {
    this.confirmMs = options.confirmMs ?? MULTIPLE_DEVICES_CONFIRM_MS;
  }

  /**
   * A student socket connected, or it opened the attempt: sockets from the lobby are open before
   * there is an attempt to monitor. Runs on its own and never throws. Reads nothing when it is
   * the participant's only socket.
   */
  check(socket: AppSocket): void {
    const others = this.hub.otherSockets(socket);
    if (others.length === 0) return;
    this.run(() => this.compare(socket, others));
  }

  /** The socket closed: its pairs are no longer two open sockets. */
  disconnected(socket: AppSocket): void {
    for (const [key, { timer, sockets }] of this.waiting) {
      if (!sockets.includes(socket)) continue;
      clearTimeout(timer);
      this.waiting.delete(key);
    }
  }

  /** Clears every timer and takes no more work. Resolves once what is running has finished. */
  async stop(): Promise<void> {
    this.stopped = true;
    for (const { timer } of this.waiting.values()) clearTimeout(timer);
    this.waiting.clear();
    await Promise.allSettled([...this.running]);
  }

  private async compare(socket: AppSocket, others: AppSocket[]): Promise<void> {
    const { data: identity } = socket;
    if (identity.kind !== 'student') return;
    const attempt = await this.integrity.monitoredAttempt(identity.participantId);
    if (!attempt) return;
    const strict = attempt.settings.monitoring === 'strict';
    // First, so the rule holds even if logging fails.
    if (strict) this.hub.replaceOlderSockets(socket);
    for (const other of others) {
      const difference = this.differenceOf(socket, other);
      if (difference === 'user_agent') await this.log(attempt, difference, socket, other);
      else if (difference === 'ip_address' && !strict) this.lookAgain(attempt, socket, other);
    }
  }

  private async log(
    attempt: MonitoredAttempt,
    difference: DeviceDifference,
    a: AppSocket,
    b: AppSocket,
  ): Promise<void> {
    const outcome = await this.integrity.recordDevices(
      attempt,
      difference,
      this.pairHash(difference, a, b),
    );
    // Nothing is recorded during a pause: look again later, if both are still there.
    if (outcome === 'paused') this.lookAgain(attempt, a, b);
  }

  /** Logs the pair after the wait if both sockets are still open then. */
  private lookAgain(attempt: MonitoredAttempt, a: AppSocket, b: AppSocket): void {
    if (this.stopped || !a.connected || !b.connected) return;
    const key = [a.id, b.id].sort().join(' ');
    if (this.waiting.has(key)) return;
    const timer = setTimeout(() => {
      this.waiting.delete(key);
      const difference = this.differenceOf(a, b);
      if (!difference || !a.connected || !b.connected) return;
      this.run(() => this.log(attempt, difference, a, b));
    }, this.confirmMs);
    // Timers never keep the process (or Jest) alive.
    timer.unref();
    this.waiting.set(key, { timer, sockets: [a, b] });
  }

  private differenceOf(a: AppSocket, b: AppSocket): DeviceDifference | null {
    if (userAgentOf(a) !== userAgentOf(b)) return 'user_agent';
    return this.ipOf(a) === this.ipOf(b) ? null : 'ip_address';
  }

  /**
   * TRUST_PROXY_HOPS counts the proxies of a REST request. With PROXY_SECRET set those come through
   * the web app's proxy, but sockets connect straight to the API: one hop less. Counting it anyway
   * would trust an address that the client wrote.
   */
  private ipOf({ handshake }: AppSocket): string {
    const { TRUST_PROXY_HOPS, PROXY_SECRET } = this.env;
    const hops = PROXY_SECRET ? Math.max(0, TRUST_PROXY_HOPS - 1) : TRUST_PROXY_HOPS;
    return clientIp(handshake.address, handshake.headers['x-forwarded-for'], hops);
  }

  /**
   * The same for both orders, and for the same two devices after they reconnect. Keyed like
   * `participants.ipHash`, so it can't be reversed by trying every address.
   */
  private pairHash(difference: DeviceDifference, a: AppSocket, b: AppSocket): string {
    const valueOf = (socket: AppSocket) =>
      difference === 'user_agent' ? userAgentOf(socket) : this.ipOf(socket);
    const pair = [difference, ...[valueOf(a), valueOf(b)].sort()];
    return createHmac('sha256', this.env.IP_HASH_SECRET).update(JSON.stringify(pair)).digest('hex');
  }

  /** Keeps the work for stop() to wait on. An error is reported and goes no further. */
  private run(work: () => Promise<void>): void {
    if (this.stopped) return;
    const running = work().catch((error: unknown) => {
      this.logger.error({ err: error }, 'Checking the participant’s devices failed');
      reportError(error, { method: 'socket', route: 'devices' });
    });
    this.running.add(running);
    void running.finally(() => this.running.delete(running));
  }
}

function userAgentOf({ handshake }: AppSocket): string {
  return handshake.headers['user-agent'] ?? '';
}
