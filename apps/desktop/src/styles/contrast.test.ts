// Read from disk: vitest replaces CSS imports, even ?raw, with an empty string.
// @ts-expect-error The app is typed without Node; only this test needs it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { themes } from "../lib/themes";

const css: string = readFileSync(new URL("./app.css", import.meta.url), "utf8");

/** The colour tokens of a theme's block. */
function tokensOf(theme: string): Record<string, string> {
  const block = new RegExp(`\\[data-theme="${theme}"\\] \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1]!, m[2]!]));
}

/** WCAG relative luminance of "#rrggbb". */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const SURFACES = ["bg", "surface", "panel", "panel-2"];

describe.each(themes.map((t) => t.id))("%s palette", (theme) => {
  const tokens = tokensOf(theme);

  it.each(SURFACES)("keeps muted and faint text readable on --%s", (surface) => {
    const muted = contrast(tokens["muted"]!, tokens[surface]!);
    const faint = contrast(tokens["faint"]!, tokens[surface]!);
    expect(faint).toBeGreaterThanOrEqual(4.5);
    expect(muted).toBeGreaterThanOrEqual(4.5);
    expect(muted).toBeGreaterThan(faint);
  });

  it("keeps the label of a danger button readable", () => {
    expect(contrast(tokens["on-danger"]!, tokens["danger"]!)).toBeGreaterThanOrEqual(4.5);
  });
});
