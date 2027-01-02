import { describe, expect, it } from "vitest";
import { DEFAULT_REMEMBERED, rememberTheme, rememberedFrom, toggledTheme } from "./themes";

describe("light/dark toggle", () => {
  it("defaults to Daylight and Midnight", () => {
    expect(toggledTheme("system", false, DEFAULT_REMEMBERED)).toBe("midnight");
    expect(toggledTheme("system", true, DEFAULT_REMEMBERED)).toBe("daylight");
  });

  it("goes to the theme last used in the other mode and back", () => {
    let remembered = rememberTheme(rememberTheme(DEFAULT_REMEMBERED, "paper"), "plum");
    expect(toggledTheme("plum", false, remembered)).toBe("paper");
    remembered = rememberTheme(remembered, "paper");
    expect(toggledTheme("paper", false, remembered)).toBe("plum");
  });

  it("keeps the remembered themes under the system preference", () => {
    const remembered = { lastLight: "rose", lastDark: "forest" } as const;
    expect(rememberTheme(remembered, "system")).toEqual(remembered);
    expect(toggledTheme("system", false, remembered)).toBe("forest");
  });

  it("counts an existing user's stored theme as the one for its mode", () => {
    expect(rememberedFrom(undefined, undefined, "dusk")).toEqual({ lastLight: "daylight", lastDark: "dusk" });
    expect(rememberedFrom(undefined, undefined, "rose")).toEqual({ lastLight: "rose", lastDark: "midnight" });
  });

  it("drops stored values that are unknown or of the other mode", () => {
    expect(rememberedFrom("plum", "nope", "system")).toEqual(DEFAULT_REMEMBERED);
    expect(rememberedFrom("paper", "obsidian", "system")).toEqual({ lastLight: "paper", lastDark: "obsidian" });
  });
});
