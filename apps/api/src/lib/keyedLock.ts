import { Injectable } from '@nestjs/common';

/**
 * An in-memory mutex per key (docs/ARCHITECTURE.md, The clock: per-session lock). Functions with
 * the same key run one after another, in the order they came; other keys don't wait. Keys in use:
 * `attempt:<id>` (finalize and monitoring events) and `session:<id>` (session commands and
 * timeouts). One instance of the API in v1, so memory is enough; database conditions are the second
 * line of defence.
 */
@Injectable()
export class KeyedLock {
  /** The tail of each key's chain. A key is removed when its chain empties. */
  private readonly tails = new Map<string, Promise<unknown>>();

  /** Keys with something running or waiting. */
  get size(): number {
    return this.tails.size;
  }

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    // Runs after the previous one, whether it resolved or threw.
    const result = previous.then(fn, fn);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return result;
  }
}
