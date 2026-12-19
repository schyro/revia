import { describe, expect, it } from "vitest";
import { isLaterVersion } from "./whats-new";

describe("isLaterVersion", () => {
  it("compares numbers, not text", () => {
    expect(isLaterVersion("0.14.0", "0.13.0")).toBe(true);
    expect(isLaterVersion("0.10.0", "0.9.9")).toBe(true);
    expect(isLaterVersion("1.0.0", "0.99.99")).toBe(true);
  });

  it("is false for the same or an earlier version", () => {
    expect(isLaterVersion("0.13.0", "0.13.0")).toBe(false);
    expect(isLaterVersion("0.12.9", "0.13.0")).toBe(false);
  });
});
