import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { clearToasts, dismissToast, pauseToasts, resumeToasts, showError, showToast, TOAST_MS, useToasts } from "./toast";

const messages = () => useToasts.getState().toasts.map((toast) => toast.message);

describe("toasts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    clearToasts();
    vi.useRealTimers();
  });

  test("disappears after the timeout", () => {
    showToast({ message: "a" });
    vi.advanceTimersByTime(TOAST_MS - 1);
    expect(messages()).toEqual(["a"]);
    vi.advanceTimersByTime(1);
    expect(messages()).toEqual([]);
  });

  test("waits while paused and then runs for the time that was left", () => {
    showToast({ message: "a" });
    vi.advanceTimersByTime(3000);
    pauseToasts("hover");
    vi.advanceTimersByTime(60_000);
    expect(messages()).toEqual(["a"]);
    resumeToasts("hover");
    vi.advanceTimersByTime(TOAST_MS - 3001);
    expect(messages()).toEqual(["a"]);
    vi.advanceTimersByTime(1);
    expect(messages()).toEqual([]);
  });

  test("stays paused until every reason is gone, also for toasts added meanwhile", () => {
    showToast({ message: "a" });
    pauseToasts("hover");
    pauseToasts("focus");
    showToast({ message: "b" });
    resumeToasts("hover");
    vi.advanceTimersByTime(60_000);
    expect(messages()).toEqual(["a", "b"]);
    resumeToasts("focus");
    vi.advanceTimersByTime(TOAST_MS);
    expect(messages()).toEqual([]);
  });

  test("can be dismissed, and an emptied stack is no longer paused", () => {
    const id = showToast({ message: "a" });
    pauseToasts("hover");
    dismissToast(id);
    expect(messages()).toEqual([]);
    showToast({ message: "b" });
    vi.advanceTimersByTime(TOAST_MS);
    expect(messages()).toEqual([]);
  });

  test("keeps the three newest", () => {
    for (const message of ["a", "b", "c", "d"]) showToast({ message });
    expect(messages()).toEqual(["b", "c", "d"]);
  });

  test("shows a repeated error once", () => {
    const first = showError("failed");
    vi.advanceTimersByTime(4000);
    expect(showError("failed")).toBe(first);
    expect(messages()).toEqual(["failed"]);
    vi.advanceTimersByTime(4000);
    expect(messages()).toEqual(["failed"]);
  });
});
