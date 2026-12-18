import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWriteQueue, flushQueues, retryDelay } from "./write-queue";

/** A write that fails `failures` times, then succeeds; records each call. */
function flaky(log: string[], label: string, failures: number) {
  let left = failures;
  return async () => {
    log.push(label);
    if (left > 0) {
      left -= 1;
      throw new Error(`${label} failed`);
    }
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("retryDelay", () => {
  it("doubles from 500 ms and caps at 30 s", () => {
    expect([1, 2, 3, 4].map(retryDelay)).toEqual([500, 1000, 2000, 4000]);
    expect(retryDelay(20)).toBe(30_000);
  });
});

describe("createWriteQueue", () => {
  it("runs writes one at a time in push order", async () => {
    const log: string[] = [];
    const queue = createWriteQueue();
    let release!: () => void;
    queue.push(
      () =>
        new Promise<void>((resolve) => {
          log.push("a:start");
          release = () => {
            log.push("a:end");
            resolve();
          };
        }),
    );
    queue.push(async () => {
      log.push("b");
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual(["a:start"]);
    release();
    await queue.idle();
    expect(log).toEqual(["a:start", "a:end", "b"]);
  });

  it("retries a failed write with growing delays and keeps later writes behind it", async () => {
    const log: string[] = [];
    const onError = vi.fn();
    const onRecover = vi.fn();
    const queue = createWriteQueue({ onError, onRecover });
    queue.push(flaky(log, "a", 3));
    queue.push(flaky(log, "b", 0));

    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual(["a"]);
    await vi.advanceTimersByTimeAsync(499);
    expect(log).toEqual(["a"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(log).toEqual(["a", "a"]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(log).toEqual(["a", "a", "a"]);
    expect(queue.busy).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(log).toEqual(["a", "a", "a", "a", "b"]);

    expect(onError.mock.calls.map(([, failures]) => failures)).toEqual([1, 2, 3]);
    expect(onRecover).toHaveBeenCalledTimes(1);
    expect(queue.busy).toBe(false);
  });

  it("reports recovery only after failures", async () => {
    const onRecover = vi.fn();
    const queue = createWriteQueue({ onRecover });
    queue.push(async () => {});
    await queue.idle();
    expect(onRecover).not.toHaveBeenCalled();
  });

  it("settles `attempted` after the first attempt and `done` after success", async () => {
    const log: string[] = [];
    const queue = createWriteQueue();
    const { attempted, done } = queue.push(flaky(log, "a", 1));
    let finished = false;
    void done.then(() => (finished = true));

    await attempted;
    expect(log).toEqual(["a"]);
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(finished).toBe(true);
  });

  it("settles `attempted` of queued writes when a write ahead of them fails", async () => {
    const queue = createWriteQueue();
    queue.push(async () => {
      throw new Error("disk full");
    });
    const behind = queue.push(async () => {});
    await behind.attempted;
    const later = queue.push(async () => {});
    await later.attempted;
    expect(queue.busy).toBe(true);
  });

  it("waits in idle() for writes pushed while it waits", async () => {
    const log: string[] = [];
    const queue = createWriteQueue();
    queue.push(async () => {
      log.push("a");
      queue.push(async () => {
        log.push("b");
      });
    });
    await queue.idle();
    expect(log).toEqual(["a", "b"]);
  });
});

describe("flushQueues", () => {
  it("resolves true at once when nothing is pending", async () => {
    await expect(flushQueues([createWriteQueue()], 2000)).resolves.toBe(true);
  });

  it("cuts a backoff wait short so a recovering write lands before the timeout", async () => {
    const log: string[] = [];
    // Long backoff: without the flush the retry would come after a minute.
    const queue = createWriteQueue({ delay: () => 60_000 });
    queue.push(flaky(log, "a", 1));
    queue.push(flaky(log, "b", 0));
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual(["a"]);

    const flushed = flushQueues([queue], 2000);
    await vi.advanceTimersByTimeAsync(0);
    await expect(flushed).resolves.toBe(true);
    expect(log).toEqual(["a", "a", "b"]);
  });

  it("gives up after the timeout while a write keeps failing", async () => {
    const queue = createWriteQueue();
    queue.push(async () => {
      throw new Error("disk full");
    });
    const healthy = createWriteQueue();
    healthy.push(async () => {});

    const flushed = flushQueues([queue, healthy], 2000);
    let result: boolean | undefined;
    void flushed.then((value) => (result = value));
    await vi.advanceTimersByTimeAsync(1999);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toBe(false);
    expect(queue.busy).toBe(true);
  });

  it("waits for a slow write that is still running", async () => {
    const queue = createWriteQueue();
    queue.push(() => new Promise<void>((resolve) => setTimeout(resolve, 1500)));
    const flushed = flushQueues([queue], 2000);
    await vi.advanceTimersByTimeAsync(1500);
    await expect(flushed).resolves.toBe(true);
  });
});
