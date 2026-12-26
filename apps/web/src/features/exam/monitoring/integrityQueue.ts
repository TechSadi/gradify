import {
  CLIENT_EVENTS,
  type ClientEventPayload,
  clientEventSchemas,
  type ClientIntegrityEventType,
  INTEGRITY_RATE_LIMIT,
  MAX_INTEGRITY_DURATION_MS,
  PARTICIPANT_FLAG_TYPES,
} from '@gradify/shared';
import type { AppSocket } from '@/lib/socket';

// Monitoring events on their way to the server (docs/SOCKET-EVENTS.md, integrity:event). An event
// is sent when the student leaves, and once more with its duration when they are back: the server
// knows it by its type and time, so sending it twice never counts twice. What waits is also kept
// in localStorage, not IndexedDB: that write is done before the page can be closed. Each event has
// its own key, so two tabs never overwrite each other's.

type IntegrityEvent = ClientEventPayload<'integrity:event'>;

const PREFIX = 'gr_ie_';
const keyOf = ({ attemptId, type, at }: IntegrityEvent) => `${PREFIX}${attemptId}_${type}_${at}`;

/** Waiting events kept per attempt. */
export const MAX_QUEUED_EVENTS = 100;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1_000;
/** An event refused for now, or whose ack was lost, is sent again after this. */
const RETRY_MS = 2_000;
/** Added to the server's rate limit window: events can arrive closer together than sent. */
const RATE_WINDOW_MARGIN_MS = 250;

const isViolation = ({ type }: IntegrityEvent) =>
  (PARTICIPANT_FLAG_TYPES as readonly string[]).includes(type);

/** Null when storage is blocked: the events are then kept in memory only. */
function deviceStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function write(event: IntegrityEvent) {
  try {
    deviceStorage()?.setItem(keyOf(event), JSON.stringify(event));
  } catch {
    // Full: memory still has it.
  }
}

/** Removes the event unless another tab has added its duration meanwhile. */
function remove(event: IntegrityEvent) {
  try {
    const storage = deviceStorage();
    const key = keyOf(event);
    if (storage?.getItem(key) === JSON.stringify(event)) storage.removeItem(key);
  } catch {
    // Blocked.
  }
}

function read(raw: string | null): IntegrityEvent | null {
  try {
    const parsed = clientEventSchemas['integrity:event'].safeParse(JSON.parse(raw ?? ''));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Every key of the queue on this device, or of one attempt. */
function keysOf(storage: Storage, attemptId = ''): string[] {
  const start = PREFIX + attemptId;
  return Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(
    (key): key is string => key?.startsWith(start) === true,
  );
}

/** The attempt's waiting events, oldest first. Deletes old and unreadable ones of any attempt. */
function load(attemptId: string): IntegrityEvent[] {
  const events: IntegrityEvent[] = [];
  try {
    const storage = deviceStorage();
    if (!storage) return events;
    for (const key of keysOf(storage)) {
      const event = read(storage.getItem(key));
      if (!event || keyOf(event) !== key || Math.abs(Date.now() - event.at) > MAX_AGE_MS) {
        storage.removeItem(key);
      } else if (event.attemptId === attemptId) events.push(event);
    }
  } catch {
    // Blocked.
  }
  return events.sort((a, b) => a.at - b.at);
}

export class IntegrityQueue {
  /** Waiting events by key, in the order they are sent. A change makes a new object. */
  private readonly events = new Map<string, IntegrityEvent>();
  /** Ignored or refused for good: sent again with a duration, they would count as new ones. */
  private readonly refused = new Set<string>();
  private socket: AppSocket | null = null;
  /** Counts connections, so an answer from before a drop is told apart. */
  private connection = 0;
  /** One event at a time. */
  private isSending = false;
  private held = false;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** When the latest events were sent. Monotonic: the device clock may jump. */
  private sentAt: number[] = [];
  private retryAt = -Infinity;

  /**
   * `settle` sends the waiting answers first, since an event may submit the exam; false means not
   * now, the exam is paused (useAnswer). `onFinalized` hears that the attempt is submitted.
   */
  constructor(
    private readonly attemptId: string,
    private readonly settle: () => Promise<boolean>,
    private readonly onFinalized: () => void,
  ) {
    for (const event of load(attemptId)) this.put(event, false);
  }

  /** Uses this socket until the returned cleanup runs. */
  attach(socket: AppSocket | null): () => void {
    this.socket = socket;
    const onChange = () => {
      this.connection += 1;
      this.isSending = false;
      this.retryAt = -Infinity;
      this.pump();
    };
    socket?.socket.on('connect', onChange);
    socket?.socket.on('disconnect', onChange);
    onChange();
    return () => {
      socket?.socket.off('connect', onChange);
      socket?.socket.off('disconnect', onChange);
      if (this.socket === socket) this.socket = null;
      onChange();
    };
  }

  /** Held while the exam is paused or being submitted: events wait. */
  setHeld(held: boolean) {
    this.held = held;
    this.pump();
  }

  readonly record = (type: ClientIntegrityEventType, at: number) => {
    if (this.stopped) return;
    this.put({ attemptId: this.attemptId, type, at });
    this.pump();
  };

  readonly finish = (type: ClientIntegrityEventType, at: number, durationMs: number) => {
    if (this.stopped) return;
    const event = {
      attemptId: this.attemptId,
      type,
      at,
      durationMs: Math.min(Math.max(0, Math.round(durationMs)), MAX_INTEGRITY_DURATION_MS),
    };
    if (this.refused.has(keyOf(event))) return;
    this.put(event);
    this.pump();
  };

  /**
   * The exam is over: nothing more is sent. Forgets what waits, for the whole attempt or, when
   * another tab carries on, only what this tab has.
   */
  stop(scope: 'attempt' | 'own') {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.timer);
    for (const event of this.events.values()) remove(event);
    this.events.clear();
    if (scope === 'own') return;
    try {
      const storage = deviceStorage();
      if (storage) for (const key of keysOf(storage, this.attemptId)) storage.removeItem(key);
    } catch {
      // Blocked.
    }
  }

  private put(event: IntegrityEvent, isNew = true) {
    const key = keyOf(event);
    this.events.set(key, event);
    if (isNew) write(event);
    if (this.events.size <= MAX_QUEUED_EVENTS) return;
    const waiting = [...this.events.values()];
    const oldest = waiting.find((one) => !isViolation(one)) ?? waiting[0]!;
    this.drop(keyOf(oldest));
  }

  private drop(key: string) {
    const event = this.events.get(key);
    if (!event) return;
    this.events.delete(key);
    remove(event);
  }

  private canSend() {
    return !this.stopped && !this.held && this.socket?.socket.connected === true;
  }

  /** How long until one more event may go; 0 for now. */
  private waitMs(): number {
    const { max, windowMs } = INTEGRITY_RATE_LIMIT;
    const free = (this.sentAt.at(-max) ?? -Infinity) + windowMs + RATE_WINDOW_MARGIN_MS;
    return Math.max(0, Math.ceil(Math.max(free, this.retryAt) - performance.now()));
  }

  private retryLater() {
    this.retryAt = performance.now() + RETRY_MS;
  }

  private pump() {
    clearTimeout(this.timer);
    if (this.isSending || !this.canSend() || this.events.size === 0) return;
    const delay = this.waitMs();
    // With no wait it goes at once: the timers of a hidden page are late.
    if (delay > 0) this.timer = setTimeout(() => this.pump(), delay);
    else void this.send();
  }

  private async send() {
    const { connection, socket } = this;
    this.isSending = true;
    const isReady = await this.settle();
    if (this.connection !== connection) return;
    // Read only now: the duration may have come meanwhile.
    const [entry] = this.events;
    if (!isReady || !entry || !socket || !this.canSend()) {
      if (!isReady) this.retryLater();
      this.isSending = false;
      return this.pump();
    }
    const [key, event] = entry;
    this.sentAt = [...this.sentAt, performance.now()].slice(-INTEGRITY_RATE_LIMIT.max);
    const ack = await socket.emitWithAck(CLIENT_EVENTS.INTEGRITY_EVENT, event).catch(() => null);
    if (this.connection !== connection || this.stopped) return;
    this.isSending = false;

    if (ack?.ok && !('ignored' in ack.data)) {
      // Kept when its duration came meanwhile: that goes next.
      if (this.events.get(key) === event) this.drop(key);
      if (ack.data.autoSubmitted) return this.onFinalized();
    } else if (!ack || (!ack.ok && ['RATE_LIMITED', 'INTERNAL_ERROR'].includes(ack.error.code))) {
      // To the back, so one the server can't store doesn't hold up the rest.
      const latest = this.events.get(key);
      this.events.delete(key);
      if (latest) this.events.set(key, latest);
      this.retryLater();
    } else {
      this.refused.add(key);
      this.drop(key);
      if (!ack.ok && ack.error.code === 'ATTEMPT_SUBMITTED') return this.onFinalized();
    }
    this.pump();
  }
}
