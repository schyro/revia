import { describe, expect, it } from "vitest";
import { ACTIONS, actionHint, formatShortcut, matchCommands, matchesAction, matchesShortcut, shortcutGroupOf, shortcutGroups, shortcutKeys, splitShortcut, type ActionDef } from "./actions";
import { en } from "./i18n/en";
import { tr } from "./i18n/tr";
import type { MessageKey } from "./i18n";

const key = (init: Partial<KeyboardEvent> & { key: string }) => ({
  code: "",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  isComposing: false,
  ...init,
});

const translateEn = (k: MessageKey) => en[k as keyof typeof en] as string;
const translateTr = (k: MessageKey) => tr[k as keyof typeof tr] as string;

describe("action registry", () => {
  it("has unique ids and translated labels", () => {
    const ids = ACTIONS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const action of ACTIONS) expect(typeof translateEn(action.labelKey)).toBe("string");
  });

  it("never gives one global combination to two runnable actions", () => {
    const commands = (ACTIONS as readonly ActionDef[]).filter((a) => a.command);
    const seen = new Map<string, string>();
    for (const action of commands) {
      for (const combo of action.keys ?? []) {
        expect(seen.get(combo), `${combo} is used by ${seen.get(combo)} and ${action.id}`).toBeUndefined();
        seen.set(combo, action.id);
      }
    }
  });

  it("groups only actions with keys and drops desktop-only ones in the browser", () => {
    const browser = shortcutGroups(false).flatMap((g) => g.actions.map((a) => a.id));
    const desktop = shortcutGroups(true).flatMap((g) => g.actions.map((a) => a.id));
    expect(browser).not.toContain("scale.reset");
    expect(desktop).toContain("scale.reset");
    expect(browser).not.toContain("board.new");
    expect(browser).toEqual(expect.arrayContaining(["shortcuts.show", "panel.closeTop", "dialog.submit"]));
  });
});

describe("shortcut list order", () => {
  it("picks the section of the open page", () => {
    expect(shortcutGroupOf({ kind: "page", whiteboard: true })).toBe("whiteboard");
    expect(shortcutGroupOf({ kind: "database" })).toBe("databases");
    expect(shortcutGroupOf({ kind: "page" })).toBe("editor");
    expect(shortcutGroupOf(undefined)).toBeNull();
  });

  it("moves that section to the top and keeps the rest in order", () => {
    const ids = (first?: "whiteboard") => shortcutGroups(false, first).map((g) => g.id);
    expect(ids("whiteboard")).toEqual(["whiteboard", ...ids().filter((id) => id !== "whiteboard")]);
    expect(ids()[0]).toBe("general");
  });
});

describe("formatting", () => {
  it("splits keys, keeping a trailing minus", () => {
    expect(splitShortcut("Mod-Shift-N")).toEqual(["Mod", "Shift", "N"]);
    expect(splitShortcut("Mod--")).toEqual(["Mod", "-"]);
  });

  it("uses words on Windows and symbols on macOS", () => {
    expect(formatShortcut("Mod-Shift-F", false)).toBe("Ctrl+Shift+F");
    expect(formatShortcut("Mod-Shift-F", true)).toBe("⌘⇧F");
    expect(formatShortcut("Mod-Alt-1", true)).toBe("⌘⌥1");
    expect(shortcutKeys("Alt-ArrowLeft", false)).toEqual(["Alt", "←"]);
    expect(formatShortcut("Mod-Enter", true)).toBe("⌘↩");
    expect(formatShortcut("Escape", false)).toBe("Esc");
  });

  it("upper-cases letters without the Turkish locale", () => {
    expect(formatShortcut("Mod-i", false)).toBe("Ctrl+I");
  });

  it("hints an action's first shortcut", () => {
    expect(actionHint("page.toggleFavorite", false)).toBe("Ctrl+Shift+F");
    expect(actionHint("search.open", true)).toBe("⌘K");
    expect(actionHint("board.new", false)).toBeUndefined();
  });
});

describe("matching key presses", () => {
  it("needs the exact modifiers", () => {
    expect(matchesShortcut(key({ key: "n", ctrlKey: true }), "Mod-N", false)).toBe(true);
    expect(matchesShortcut(key({ key: "N", ctrlKey: true, shiftKey: true }), "Mod-N", false)).toBe(false);
    expect(matchesShortcut(key({ key: "N", ctrlKey: true, shiftKey: true }), "Mod-Shift-N", false)).toBe(true);
    expect(matchesShortcut(key({ key: "n", ctrlKey: true, altKey: true }), "Mod-N", false)).toBe(false);
    expect(matchesShortcut(key({ key: "n" }), "Mod-N", false)).toBe(false);
  });

  it("reads Mod as Cmd on macOS", () => {
    expect(matchesShortcut(key({ key: "w", metaKey: true }), "Mod-W", true)).toBe(true);
    expect(matchesShortcut(key({ key: "w", ctrlKey: true }), "Mod-W", true)).toBe(false);
  });

  it("falls back to the physical key on non-Latin layouts", () => {
    expect(matchesShortcut(key({ key: "ц", code: "KeyW", ctrlKey: true }), "Mod-W", false)).toBe(true);
  });

  it("accepts punctuation typed with Shift", () => {
    // Turkish Q types "/" with Shift+7.
    expect(matchesAction(key({ key: "/", code: "Digit7", ctrlKey: true, shiftKey: true }), "shortcuts.show", false)).toBe(true);
    expect(matchesAction(key({ key: "/", ctrlKey: true }), "shortcuts.show", false)).toBe(true);
    expect(matchesAction(key({ key: "\\", ctrlKey: true }), "sidebar.toggle", false)).toBe(true);
  });

  it("matches named keys and alternatives", () => {
    expect(matchesAction(key({ key: "Enter", ctrlKey: true }), "dialog.submit", false)).toBe(true);
    expect(matchesAction(key({ key: "Enter", ctrlKey: true, shiftKey: true }), "dialog.submit", false)).toBe(false);
    expect(matchesAction(key({ key: "p", ctrlKey: true }), "search.open", false)).toBe(true);
    expect(matchesAction(key({ key: "Z", ctrlKey: true, shiftKey: true }), "redo", false)).toBe(true);
  });

  it("ignores key presses while composing", () => {
    expect(matchesShortcut(key({ key: "n", ctrlKey: true, isComposing: true }), "Mod-N", false)).toBe(false);
  });
});

describe("matching commands", () => {
  const commands = (ACTIONS as readonly ActionDef[]).filter((a) => a.command);
  const ids = (query: string, translate = translateEn) => matchCommands(query, commands, translate).map((a) => a.id);

  it("keeps every command for an empty query", () => {
    expect(ids("")).toHaveLength(commands.length);
  });

  it("ranks a label start before a word inside the label", () => {
    const found = ids("new");
    expect(found[0]).toBe("page.new");
    expect(found).toEqual(expect.arrayContaining(["board.new", "table.new", "folder.new"]));
  });

  it("needs every word to match", () => {
    expect(ids("new board")[0]).toBe("board.new");
    expect(ids("new board")).not.toContain("table.new");
    expect(ids("board zebra")).toEqual([]);
  });

  it("matches English keywords", () => {
    expect(ids("dark")).toContain("theme.toggle");
    expect(ids("bin")).toContain("nav.trash");
  });

  it("matches translated labels, folding case and Turkish letters", () => {
    expect(ids("CÖP", translateTr)).toContain("nav.trash");
    expect(ids("kisayol", translateTr)).toContain("shortcuts.show");
    expect(ids("İnbox")).toContain("inbox.toggle");
  });
});
