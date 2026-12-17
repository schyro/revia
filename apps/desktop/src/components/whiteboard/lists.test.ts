import { expect, test } from "vitest";
import { listKind, nextPrefix, renumber, setList, toggleCheck } from "./lists";

test("listKind needs the same prefix on every non-empty line", () => {
  expect(listKind("")).toBeNull();
  expect(listKind("plain")).toBeNull();
  expect(listKind("• a\n\n• b")).toBe("bullet");
  expect(listKind("1. a\n2. b")).toBe("number");
  expect(listKind("☐ a\n☑ b")).toBe("check");
  expect(listKind("• a\nb")).toBeNull();
  expect(listKind("• a\n1. b")).toBeNull();
});

test("setList converts every non-empty line and removes prefixes with null", () => {
  expect(setList("a\n\nb", "bullet")).toBe("• a\n\n• b");
  expect(setList("a\nb\nc", "number")).toBe("1. a\n2. b\n3. c");
  expect(setList("• a\n• b", "number")).toBe("1. a\n2. b");
  expect(setList("☑ a\n☑ b", "check")).toBe("☐ a\n☐ b");
  expect(setList("1. a\n2. b", "check")).toBe("☐ a\n☐ b");
  expect(setList("1. a\n☑ b\n• c", null)).toBe("a\nb\nc");
});

test("renumber makes each run of numbered lines sequential", () => {
  expect(renumber("1. a\n3. b\n7. c")).toBe("1. a\n2. b\n3. c");
  expect(renumber("5. a\nplain\n9. b\n9. c")).toBe("1. a\nplain\n1. b\n2. c");
  expect(renumber("• a\n2. b")).toBe("• a\n1. b");
});

test("toggleCheck flips one line and ignores others", () => {
  expect(toggleCheck("☐ a\n☐ b", 1)).toBe("☐ a\n☑ b");
  expect(toggleCheck("☑ a", 0)).toBe("☐ a");
  expect(toggleCheck("• a", 0)).toBe("• a");
  expect(toggleCheck("☐ a", 3)).toBe("☐ a");
});

test("nextPrefix continues the list of a line", () => {
  expect(nextPrefix("• a")).toBe("• ");
  expect(nextPrefix("9. a")).toBe("10. ");
  expect(nextPrefix("☑ a")).toBe("☐ ");
  expect(nextPrefix("a")).toBe("");
});
