export type SaveState = 'saved' | 'saving' | 'failed';

/** The exam changed elsewhere, and `onConflict` has already dealt with it. */
export class SaveConflict extends Error {
  override name = 'SaveConflict';
}

interface SaveQueueOptions {
  /** Sends the latest content of `key`. Must call fetch before its first await (see sendNow). */
  save: (key: string) => Promise<unknown>;
  /** Whether the API refused because the exam changed elsewhere: trying again can't help. */
  isConflict: (key: string, error: unknown) => boolean;
  onConflict: () => void;
  onState: (state: SaveState) => void;
  debounceMs: number;
}

/**
 * Autosave for one exam. `edit` marks a part as changed; it is saved once the teacher pauses.
 * Requests go one at a time, so an older save can never land after a newer one. A failed save
 * keeps its part marked and waits for the next edit or `flush`: nothing retries on a timer.
 */
export class SaveQueue {
  private readonly changed = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private tail: Promise<unknown> = Promise.resolve();
  private running = 0;
  private failed = false;
  private state: SaveState = 'saved';

  constructor(private readonly options: SaveQueueOptions) {}

  edit(key: string): void {
    this.changed.add(key);
    this.failed = false;
    this.schedule();
    this.report();
  }

  /** Forgets changes that no longer matter, such as those of a deleted question. */
  forget(key: string): void {
    this.changed.delete(key);
    this.report();
  }

  /** Saves what has changed, now. Never rejects: the state tells how it went. */
  async flush(): Promise<void> {
    if (this.changed.size === 0) return;
    await this.enqueue(() => this.saveChanged()).catch(() => undefined);
  }

  /** Saves what has changed, then runs `task`. Rejects without running it when that fails. */
  run<T>(task: () => Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      await this.saveChanged();
      return task();
    });
  }

  /** For a page that is going away: nothing may wait, so every change is sent at once. */
  sendNow(): void {
    clearTimeout(this.timer);
    this.failed = false;
    for (const key of [...this.changed]) {
      void this.track(() => this.saveOne(key)).catch(() => undefined);
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.track(() => this.tail.then(task));
    this.tail = result.catch(() => undefined);
    return result;
  }

  private async track<T>(task: () => Promise<T>): Promise<T> {
    this.running++;
    this.report();
    try {
      return await task();
    } finally {
      this.running--;
      this.report();
    }
  }

  private async saveChanged(): Promise<void> {
    clearTimeout(this.timer);
    this.failed = false;
    this.report();
    let hasConflict = false;
    // Only what has changed so far: later edits have their own timer.
    for (const key of [...this.changed]) {
      if (!this.changed.has(key)) continue;
      try {
        await this.saveOne(key);
      } catch (error) {
        if (!this.options.isConflict(key, error)) throw error;
        hasConflict = true;
      }
    }
    if (hasConflict) {
      this.options.onConflict();
      throw new SaveConflict();
    }
  }

  private async saveOne(key: string): Promise<void> {
    this.changed.delete(key);
    try {
      await this.options.save(key);
    } catch (error) {
      if (!this.options.isConflict(key, error)) {
        this.changed.add(key);
        this.failed = true;
      }
      throw error;
    }
  }

  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.options.debounceMs);
  }

  private report(): void {
    const next = this.failed
      ? 'failed'
      : this.running > 0 || this.changed.size > 0
        ? 'saving'
        : 'saved';
    if (next === this.state) return;
    this.state = next;
    this.options.onState(next);
  }
}
