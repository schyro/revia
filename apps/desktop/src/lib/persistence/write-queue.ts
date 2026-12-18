/*
 * A serialized write queue with retries, free of Tauri so it can be unit tested.
 * Each persisted doc owns one. Writes run one at a time in the order they were pushed;
 * a failed write is retried with a growing delay until it succeeds, and later writes
 * wait behind it so the store never sees updates out of order.
 */

/** Delay before the next retry after `failures` failed attempts in a row (1, 2, …). */
export function retryDelay(failures: number): number {
  const base = 500;
  const max = 30_000;
  return Math.min(max, base * 2 ** Math.max(0, failures - 1));
}

export type WriteQueueOptions = {
  /** Called on every failed attempt, with the number of failures in a row so far. */
  onError?: (error: unknown, failures: number) => void;
  /** Called after a write succeeds that followed one or more failures. */
  onRecover?: () => void;
  /** Overrides the backoff schedule (tests). */
  delay?: (failures: number) => number;
};

export type PushResult = {
  /** Settles once the write has succeeded. Never rejects. */
  done: Promise<void>;
  /**
   * Settles after the write's first attempt, whether it succeeded or failed, or as soon
   * as a write ahead of it fails: callers that only need "tried" must not wait out an outage.
   */
  attempted: Promise<void>;
};

export type WriteQueue = {
  push(write: () => Promise<void>): PushResult;
  /** Settles when the queue is empty, including writes pushed while waiting. */
  idle(): Promise<void>;
  /** Whether writes are pending or running. */
  readonly busy: boolean;
  /** Cuts a pending backoff wait short, so a waiting retry runs now. */
  retryNow(): void;
};

export function createWriteQueue(options: WriteQueueOptions = {}): WriteQueue {
  const delay = options.delay ?? retryDelay;
  let tail: Promise<void> = Promise.resolve();
  let pending = 0;
  // Consecutive failures across writes: the backoff keeps growing until something succeeds.
  let failures = 0;
  let wake: (() => void) | null = null;
  // `attempted` callbacks of writes not tried yet; released when a write ahead fails.
  const waiting = new Set<() => void>();

  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        wake = null;
        resolve();
      }
      wake = done;
    });

  return {
    push(write) {
      pending += 1;
      let markAttempted!: () => void;
      const attempted = new Promise<void>((resolve) => (markAttempted = resolve));
      if (failures > 0) markAttempted();
      else waiting.add(markAttempted);
      const run = async () => {
        for (;;) {
          try {
            await write();
            waiting.delete(markAttempted);
            markAttempted();
            if (failures > 0) {
              failures = 0;
              options.onRecover?.();
            }
            return;
          } catch (error) {
            failures += 1;
            for (const release of waiting) release();
            waiting.clear();
            markAttempted();
            options.onError?.(error, failures);
            await wait(delay(failures));
          }
        }
      };
      const done = tail.then(run).finally(() => {
        pending -= 1;
      });
      tail = done;
      return { done, attempted };
    },
    async idle() {
      let current: Promise<void>;
      do {
        current = tail;
        await current;
      } while (current !== tail);
    },
    get busy() {
      return pending > 0;
    },
    retryNow() {
      wake?.();
    },
  };
}

/**
 * Waits for every queue to finish its pending writes, at most `timeoutMs`. Backoff
 * waits are cut short first. Resolves true when everything was written in time.
 */
export async function flushQueues(queues: Iterable<WriteQueue>, timeoutMs: number): Promise<boolean> {
  const busy = [...queues].filter((queue) => queue.busy);
  if (busy.length === 0) return true;
  for (const queue of busy) queue.retryNow();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  try {
    return await Promise.race([Promise.all(busy.map((queue) => queue.idle())).then(() => true as const), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
