import { describe, expect, it } from "vitest";
import { formatLogArgs, redact } from "./app-log";

describe("redact", () => {
  it("removes credentials from URLs, headers and tokens", () => {
    expect(redact("wss://r.dev/parties/x?dev-id=1&ticket=abc.def&x=2")).toBe("wss://r.dev/parties/x?dev-id=1&ticket=[redacted]&x=2");
    expect(redact("https://user:pass@r.dev/config")).toBe("https://[redacted]@r.dev/config");
    expect(redact("Authorization: Bearer eyJ.abc-_=")).toBe("Authorization: Bearer [redacted]");
    expect(redact("token ghu_1234567890abcdef failed")).toBe("token [redacted] failed");
  });
});

describe("formatLogArgs", () => {
  it("joins values and fills placeholders", () => {
    expect(formatLogArgs(["Failed to load %s (%d)", "page", 3, { id: 1 }])).toBe('Failed to load page (3) {"id":1}');
  });

  it("keeps an error's message and cause", () => {
    const text = formatLogArgs(["Save failed", Object.assign(new Error("disk full"), { cause: new Error("quota") })]);
    expect(text).toContain("Save failed Error: disk full");
    expect(text).toContain("Caused by: Error: quota");
  });

  it("survives values that cannot be serialized and truncates long ones", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(formatLogArgs([circular, 1n, undefined])).toBe("[object Object] 1 undefined");
    expect(formatLogArgs(["x".repeat(10_000)]).length).toBeLessThan(4100);
  });
});
