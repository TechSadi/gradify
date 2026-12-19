import { KeyedLock } from './keyedLock';

/** A promise and the function that resolves it. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

describe('KeyedLock', () => {
  it('runs one function at a time per key, in the order they came', async () => {
    const lock = new KeyedLock();
    const order: string[] = [];
    const gate = deferred();

    const first = lock.run('attempt:a', async () => {
      order.push('first starts');
      await gate.promise;
      order.push('first ends');
      return 1;
    });
    const second = lock.run('attempt:a', async () => {
      order.push('second starts');
      return 2;
    });
    await tick();
    expect(order).toEqual(['first starts']);

    gate.resolve();

    expect(await Promise.all([first, second])).toEqual([1, 2]);
    expect(order).toEqual(['first starts', 'first ends', 'second starts']);
  });

  it('runs different keys at the same time', async () => {
    const lock = new KeyedLock();
    const gate = deferred();
    const started: string[] = [];

    const a = lock.run('attempt:a', async () => {
      started.push('a');
      await gate.promise;
    });
    const b = lock.run('session:a', async () => {
      started.push('b');
    });
    await b;

    expect(started).toEqual(['a', 'b']);
    gate.resolve();
    await a;
  });

  it('releases the key when the function throws, and passes the error on', async () => {
    const lock = new KeyedLock();

    await expect(
      lock.run('attempt:a', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect(await lock.run('attempt:a', async () => 'next')).toBe('next');
  });

  it('forgets a key once nothing waits on it', async () => {
    const lock = new KeyedLock();
    const gate = deferred();

    const running = lock.run('attempt:a', () => gate.promise);
    const waiting = lock.run('attempt:a', async () => {});
    expect(lock.size).toBe(1);

    gate.resolve();
    await Promise.all([running, waiting]);

    expect(lock.size).toBe(0);
  });
});
