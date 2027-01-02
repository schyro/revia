import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { loadLastView, recordLastView } from "./last-view";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

test("remembers the last view of each database", () => {
  recordLastView("a", "1");
  recordLastView("b", "2");
  recordLastView("a", "3");
  expect(loadLastView("a")).toBe("3");
  expect(loadLastView("b")).toBe("2");
  expect(loadLastView("c")).toBeNull();
});

test("drops the databases opened longest ago", () => {
  for (let i = 0; i < 201; i++) recordLastView(`db${i}`, "v");
  expect(loadLastView("db0")).toBeNull();
  expect(loadLastView("db1")).toBe("v");
  expect(loadLastView("db200")).toBe("v");
});

test("ignores damaged data and blocked storage", () => {
  store.set("revia:last-views", '[["a"], 5, null, ["b", "2"]]');
  expect(loadLastView("a")).toBeNull();
  expect(loadLastView("b")).toBe("2");
  const blocked = () => {
    throw new Error("blocked");
  };
  vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
  expect(loadLastView("b")).toBeNull();
  expect(() => recordLastView("a", "1")).not.toThrow();
});
