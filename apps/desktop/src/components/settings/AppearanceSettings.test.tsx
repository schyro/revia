// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});

const { AppearanceSettings } = await import("./AppearanceSettings");
const { themes, toggledTheme, useAppearance } = await import("../../lib/appearance");

let root: Root;
const tiles = () => [...document.querySelectorAll<HTMLElement>("[role=radiogroup]")[0]!.querySelectorAll<HTMLElement>("[role=radio]")];
const checked = () => tiles().findIndex((tile) => tile.getAttribute("aria-checked") === "true");
const stored = () => JSON.parse(localStorage.getItem("revia-appearance")!).state;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.innerHTML = "<main></main>";
  root = createRoot(document.querySelector("main")!);
  await act(async () => root.render(<AppearanceSettings />));
});

afterEach(() => act(async () => root.unmount()));

test("every theme tile selects, applies and stores its theme", async () => {
  expect(checked()).toBe(0);
  for (const [index, theme] of themes.entries()) {
    await act(async () => tiles()[index + 1]!.click());
    expect(checked()).toBe(index + 1);
    expect(document.documentElement.dataset.theme).toBe(theme.id);
    expect(document.documentElement.dataset.mode).toBe(theme.mode);
    expect(stored().theme).toBe(theme.id);
  }
  await act(async () => tiles()[0]!.click());
  expect(checked()).toBe(0);
  expect(stored()).toMatchObject({ theme: "system", lastLight: "rose", lastDark: "plum" });
});

test("the toggle goes back to the theme chosen in the settings", async () => {
  await act(async () => tiles()[2]!.click());
  await act(async () => tiles()[6]!.click());
  const { theme, lastLight, lastDark } = useAppearance.getState();
  expect([theme, toggledTheme(theme, false, { lastLight, lastDark })]).toEqual(["forest", "paper"]);
});
