import { describe, expect, it } from "vitest";
import { findActionOf } from "./find-shortcuts";

const stroke = (key: string, mods: Partial<Parameters<typeof findActionOf>[0]> = {}) => ({
  key,
  code: "",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  isComposing: false,
  ...mods,
});

describe("findActionOf", () => {
  it("maps the find keys", () => {
    expect(findActionOf(stroke("f", { ctrlKey: true }), false)).toBe("open");
    expect(findActionOf(stroke("g", { ctrlKey: true }), false)).toBe("next");
    expect(findActionOf(stroke("G", { ctrlKey: true, shiftKey: true }), false)).toBe("previous");
    expect(findActionOf(stroke("F3"), false)).toBe("next");
    expect(findActionOf(stroke("F3", { shiftKey: true }), false)).toBe("previous");
    expect(findActionOf(stroke("f", { metaKey: true }), true)).toBe("open");
  });

  it("uses the physical key on non-Latin layouts", () => {
    expect(findActionOf(stroke("а", { ctrlKey: true, code: "KeyF" }), false)).toBe("open");
  });

  it("leaves other combinations alone", () => {
    expect(findActionOf(stroke("F", { ctrlKey: true, shiftKey: true }), false)).toBeNull();
    expect(findActionOf(stroke("f", { ctrlKey: true, altKey: true }), false)).toBeNull();
    expect(findActionOf(stroke("f"), false)).toBeNull();
    expect(findActionOf(stroke("f", { ctrlKey: true }), true)).toBeNull();
  });
});
