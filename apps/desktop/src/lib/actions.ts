import { foldText } from "@revia/core";
import type { Tool } from "../components/whiteboard/Controls";
import type { MessageKey } from "./i18n";

/*
 * The app's action registry: every keyboard shortcut and every command of the command palette
 * is described here once. Shortcut handlers, menu hints, the palette and the shortcut list all
 * read from it, so a combination is written in one place only.
 *
 * A shortcut is written like BlockNote's badges: keys joined by "-", for example "Mod-Shift-N".
 * "Mod" is Ctrl, or Cmd on macOS. Entries without a `command` flag are shown in the shortcut
 * list only; keys handled elsewhere (the editor, the page tree, boards, whiteboards) are
 * listed for reference. The whiteboard reads its tool keys from here.
 */

export const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform);

export type ActionGroup = "general" | "create" | "navigation" | "sidebar" | "databases" | "whiteboard" | "editor" | "panels";

export type ActionDef = {
  id: string;
  labelKey: MessageKey;
  group: ActionGroup;
  /** Alternative combinations; the first one is shown in menus. */
  keys?: string[];
  /** Offered in the command palette. */
  command?: boolean;
  /** Extra English search words for the palette, matched next to the translated label. */
  keywords?: string[];
  /** Only in the desktop app (for example the webview zoom). */
  desktopOnly?: boolean;
};

export const ACTIONS = [
  // General
  { id: "search.open", labelKey: "search.pages", group: "general", keys: ["Mod-K", "Mod-P"] },
  // Find in page keys are handled by lib/find-shortcuts.ts; these entries only list them.
  { id: "find.open", labelKey: "shortcuts.findInPage", group: "general", keys: ["Mod-F"] },
  { id: "find.next", labelKey: "find.next", group: "general", keys: ["Enter", "Mod-G", "F3"] },
  { id: "find.previous", labelKey: "find.previous", group: "general", keys: ["Shift-Enter", "Mod-Shift-G", "Shift-F3"] },
  { id: "shortcuts.show", labelKey: "shortcuts.showList", group: "general", keys: ["Mod-/"], command: true, keywords: ["keyboard", "keys", "help", "hotkeys"] },
  { id: "settings.open", labelKey: "shortcuts.openSettings", group: "general", keys: ["Mod-,"], command: true, keywords: ["preferences", "options"] },
  { id: "sidebar.toggle", labelKey: "shortcuts.toggleSidebar", group: "general", keys: ["Mod-\\"], command: true, keywords: ["panel", "hide", "show"] },
  { id: "theme.toggle", labelKey: "commands.toggleTheme", group: "general", command: true, keywords: ["dark", "light", "mode", "appearance", "theme"] },
  { id: "page.toggleFavorite", labelKey: "shortcuts.toggleFavorite", group: "general", keys: ["Mod-Shift-F"], command: true, keywords: ["favorite", "star", "bookmark"] },
  { id: "page.copyLink", labelKey: "commands.copyPageLink", group: "general", keys: ["Mod-Shift-C"], command: true, keywords: ["share", "url", "link"] },
  { id: "undo", labelKey: "shortcuts.undo", group: "general", keys: ["Mod-Z"] },
  { id: "redo", labelKey: "shortcuts.redo", group: "general", keys: ["Mod-Y", "Mod-Shift-Z"] },
  { id: "scale.change", labelKey: "shortcuts.changeAppScale", group: "general", keys: ["Mod-+", "Mod--"], desktopOnly: true },
  { id: "scale.reset", labelKey: "shortcuts.resetAppScale", group: "general", keys: ["Mod-0"], desktopOnly: true },

  // Creating
  { id: "page.new", labelKey: "pages.newPage", group: "create", keys: ["Mod-N"], command: true, keywords: ["create", "add", "document"] },
  { id: "page.newSubpage", labelKey: "shortcuts.createSubpage", group: "create", keys: ["Mod-Shift-N"], command: true, keywords: ["create", "add", "child"] },
  { id: "board.new", labelKey: "commands.newBoard", group: "create", command: true, keywords: ["create", "add", "database", "kanban"] },
  { id: "table.new", labelKey: "commands.newTable", group: "create", command: true, keywords: ["create", "add", "database", "grid"] },
  { id: "whiteboard.new", labelKey: "commands.newWhiteboard", group: "create", command: true, keywords: ["create", "add", "canvas", "draw"] },
  { id: "folder.new", labelKey: "pages.newFolder", group: "create", command: true, keywords: ["create", "add", "directory"] },

  // Navigation
  { id: "nav.back", labelKey: "shortcuts.goBack", group: "navigation", keys: ["Alt-ArrowLeft", "Mod-["], command: true, keywords: ["history", "previous"] },
  { id: "nav.forward", labelKey: "shortcuts.goForward", group: "navigation", keys: ["Alt-ArrowRight", "Mod-]"], command: true, keywords: ["history", "next"] },
  { id: "nav.home", labelKey: "commands.goHome", group: "navigation", command: true, keywords: ["start", "dashboard"] },
  { id: "inbox.toggle", labelKey: "shortcuts.toggleInbox", group: "navigation", keys: ["Mod-Shift-I"], command: true, keywords: ["notifications", "mentions"] },
  { id: "tasks.open", labelKey: "shortcuts.openMyTasks", group: "navigation", keys: ["Mod-Shift-M"], command: true, keywords: ["todo", "assigned"] },
  { id: "nav.meetings", labelKey: "commands.openMeetings", group: "navigation", command: true, keywords: ["calendar", "notes"] },
  { id: "nav.archive", labelKey: "commands.openArchive", group: "navigation", command: true, keywords: ["archived"] },
  { id: "nav.trash", labelKey: "commands.openTrash", group: "navigation", command: true, keywords: ["bin", "deleted", "restore"] },
  { id: "changelog.open", labelKey: "commands.openChangelog", group: "navigation", command: true, keywords: ["release", "notes", "whats new", "version"] },

  // Sidebar (page tree)
  { id: "tree.move", labelKey: "shortcuts.previousOrNextPage", group: "sidebar", keys: ["ArrowUp", "ArrowDown"] },
  { id: "tree.expand", labelKey: "shortcuts.expandOrFirstSubpage", group: "sidebar", keys: ["ArrowRight"] },
  { id: "tree.collapse", labelKey: "shortcuts.collapseOrParent", group: "sidebar", keys: ["ArrowLeft"] },
  { id: "tree.edge", labelKey: "shortcuts.firstOrLastPage", group: "sidebar", keys: ["Home", "End"] },
  { id: "tree.open", labelKey: "shortcuts.openPage", group: "sidebar", keys: ["Enter"] },
  { id: "tree.rename", labelKey: "shortcuts.renamePage", group: "sidebar", keys: ["F2"] },
  { id: "tree.trash", labelKey: "shortcuts.trashPage", group: "sidebar", keys: ["Delete"] },
  { id: "tree.menu", labelKey: "shortcuts.openMenu", group: "sidebar", keys: ["Shift-F10", "ContextMenu"] },
  { id: "tree.jump", labelKey: "shortcuts.jumpToPage", group: "sidebar", keys: ["A–Z"] },
  { id: "tree.moveFavorite", labelKey: "shortcuts.moveFavorite", group: "sidebar", keys: ["Alt-ArrowUp", "Alt-ArrowDown"] },

  // Boards and tables
  { id: "db.move", labelKey: "shortcuts.moveCursor", group: "databases", keys: ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"] },
  { id: "db.nextCell", labelKey: "shortcuts.nextCell", group: "databases", keys: ["Tab", "Shift-Tab"] },
  { id: "db.editCell", labelKey: "shortcuts.editCell", group: "databases", keys: ["Enter"] },
  { id: "db.leaveCell", labelKey: "shortcuts.leaveCell", group: "databases", keys: ["Escape"] },
  { id: "db.selectRow", labelKey: "shortcuts.selectRow", group: "databases", keys: ["Space"] },
  { id: "db.openRow", labelKey: "shortcuts.openRow", group: "databases", keys: ["Mod-Enter"] },
  { id: "db.openCard", labelKey: "shortcuts.openCard", group: "databases", keys: ["Enter"] },
  { id: "db.moveCard", labelKey: "shortcuts.moveCard", group: "databases", keys: ["Mod-Shift-ArrowLeft", "Mod-Shift-ArrowRight"] },
  { id: "db.reorderCard", labelKey: "shortcuts.reorderCard", group: "databases", keys: ["Mod-Shift-ArrowUp", "Mod-Shift-ArrowDown"] },
  { id: "db.menu", labelKey: "shortcuts.openMenu", group: "databases", keys: ["Shift-F10", "ContextMenu"] },

  // Whiteboard (keys handled by components/whiteboard/Whiteboard.tsx)
  { id: "board.tool.select", labelKey: "whiteboard.tool.select", group: "whiteboard", keys: ["V", "1"] },
  { id: "board.tool.hand", labelKey: "whiteboard.tool.hand", group: "whiteboard", keys: ["H"] },
  { id: "board.tool.sticky", labelKey: "whiteboard.tool.sticky", group: "whiteboard", keys: ["S"] },
  { id: "board.tool.text", labelKey: "whiteboard.tool.text", group: "whiteboard", keys: ["T"] },
  { id: "board.tool.rect", labelKey: "whiteboard.tool.rect", group: "whiteboard", keys: ["R"] },
  { id: "board.tool.ellipse", labelKey: "whiteboard.tool.ellipse", group: "whiteboard", keys: ["O"] },
  { id: "board.tool.diamond", labelKey: "whiteboard.tool.diamond", group: "whiteboard", keys: ["D"] },
  { id: "board.tool.arrow", labelKey: "whiteboard.tool.arrow", group: "whiteboard", keys: ["A"] },
  { id: "board.tool.line", labelKey: "whiteboard.tool.line", group: "whiteboard", keys: ["L"] },
  { id: "board.tool.draw", labelKey: "whiteboard.tool.draw", group: "whiteboard", keys: ["P"] },
  { id: "board.tool.eraser", labelKey: "whiteboard.tool.eraser", group: "whiteboard", keys: ["E"] },
  { id: "board.tool.frame", labelKey: "whiteboard.tool.frame", group: "whiteboard", keys: ["F"] },
  { id: "board.tool.image", labelKey: "whiteboard.tool.image", group: "whiteboard", keys: ["I"] },
  { id: "board.selectAll", labelKey: "whiteboard.selectAll", group: "whiteboard", keys: ["Mod-A"] },
  { id: "board.duplicate", labelKey: "common.duplicate", group: "whiteboard", keys: ["Mod-D"] },
  { id: "board.front", labelKey: "whiteboard.bringToFront", group: "whiteboard", keys: ["Mod-]"] },
  { id: "board.back", labelKey: "whiteboard.sendToBack", group: "whiteboard", keys: ["Mod-["] },
  { id: "board.delete", labelKey: "whiteboard.delete", group: "whiteboard", keys: ["Delete", "Backspace"] },
  { id: "board.editText", labelKey: "whiteboard.editText", group: "whiteboard", keys: ["Enter"] },
  { id: "board.nudge", labelKey: "shortcuts.nudge", group: "whiteboard", keys: ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"] },
  { id: "board.nudgeFar", labelKey: "shortcuts.nudgeFar", group: "whiteboard", keys: ["Shift-ArrowUp", "Shift-ArrowDown", "Shift-ArrowLeft", "Shift-ArrowRight"] },
  { id: "board.pan", labelKey: "shortcuts.pan", group: "whiteboard", keys: ["Space"] },
  { id: "board.zoomToFit", labelKey: "whiteboard.zoomToFit", group: "whiteboard", keys: ["Shift-1"] },
  { id: "board.actualSize", labelKey: "shortcuts.actualSize", group: "whiteboard", keys: ["Shift-0"] },
  { id: "board.deselect", labelKey: "shortcuts.deselect", group: "whiteboard", keys: ["Escape"] },

  // Editor
  { id: "editor.insertBlock", labelKey: "shortcuts.insertBlock", group: "editor", keys: ["/"] },
  { id: "editor.mention", labelKey: "shortcuts.mention", group: "editor", keys: ["@"] },
  { id: "editor.bold", labelKey: "editor.format.bold", group: "editor", keys: ["Mod-B"] },
  { id: "editor.italic", labelKey: "editor.format.italic", group: "editor", keys: ["Mod-I"] },
  { id: "editor.underline", labelKey: "editor.format.underline", group: "editor", keys: ["Mod-U"] },
  { id: "editor.strike", labelKey: "editor.format.strikethrough", group: "editor", keys: ["Mod-Shift-S"] },
  { id: "editor.code", labelKey: "editor.format.inlineCode", group: "editor", keys: ["Mod-E"] },
  { id: "editor.h1", labelKey: "editor.format.heading1", group: "editor", keys: ["Mod-Alt-1"] },
  { id: "editor.h2", labelKey: "editor.format.heading2", group: "editor", keys: ["Mod-Alt-2"] },
  { id: "editor.h3", labelKey: "editor.format.heading3", group: "editor", keys: ["Mod-Alt-3"] },
  { id: "editor.bullets", labelKey: "editor.format.bulletedList", group: "editor", keys: ["Mod-Shift-8"] },
  { id: "editor.numbers", labelKey: "editor.format.numberedList", group: "editor", keys: ["Mod-Shift-7"] },
  { id: "editor.checklist", labelKey: "editor.format.checklist", group: "editor", keys: ["Mod-Shift-9"] },
  { id: "editor.toggle", labelKey: "editor.format.toggleList", group: "editor", keys: ["Mod-Shift-6"] },
  { id: "editor.codeBlock", labelKey: "editor.format.codeBlock", group: "editor", keys: ["Mod-Alt-C"] },
  { id: "editor.plain", labelKey: "editor.format.plainText", group: "editor", keys: ["Mod-Alt-0"] },

  // Panels
  { id: "panel.close", labelKey: "shortcuts.closePanel", group: "panels", keys: ["Escape"] },
  { id: "panel.closeTop", labelKey: "shortcuts.closeTopPanel", group: "panels", keys: ["Mod-W"] },
  { id: "dialog.submit", labelKey: "shortcuts.submitDialog", group: "panels", keys: ["Mod-Enter"] },
] as const satisfies readonly ActionDef[];

export type ActionId = (typeof ACTIONS)[number]["id"];

const byId = new Map<string, ActionDef>(ACTIONS.map((action) => [action.id, action]));

export function actionById(id: ActionId): ActionDef {
  return byId.get(id)!;
}

/** The action that picks a whiteboard tool. A tool without one fails to compile where this is used. */
export function toolActionId(tool: Tool): ActionId {
  return `board.tool.${tool}`;
}

/** The order and titles of the shortcut list's sections. */
export const ACTION_GROUPS: { id: ActionGroup; titleKey: MessageKey }[] = [
  { id: "general", titleKey: "shortcuts.group.general" },
  { id: "create", titleKey: "shortcuts.group.create" },
  { id: "navigation", titleKey: "shortcuts.group.navigation" },
  { id: "sidebar", titleKey: "shortcuts.group.sidebar" },
  { id: "databases", titleKey: "shortcuts.group.databases" },
  { id: "whiteboard", titleKey: "whiteboard.title" },
  { id: "editor", titleKey: "shortcuts.group.editor" },
  { id: "panels", titleKey: "shortcuts.group.panels" },
];

/** The shortcut list section that belongs to the open page; null without one. */
export function shortcutGroupOf(page: { kind: string; whiteboard?: boolean } | undefined): ActionGroup | null {
  if (!page) return null;
  if (page.whiteboard) return "whiteboard";
  return page.kind === "database" ? "databases" : "editor";
}

/**
 * The actions that have keys, grouped in display order with `first` moved to the top;
 * `desktop` keeps the desktop-only ones.
 */
export function shortcutGroups(desktop: boolean, first: ActionGroup | null = null): { id: ActionGroup; titleKey: MessageKey; actions: ActionDef[] }[] {
  const ordered = [...ACTION_GROUPS].sort((a, b) => Number(b.id === first) - Number(a.id === first));
  return ordered
    .map((group) => ({
      ...group,
      actions: (ACTIONS as readonly ActionDef[]).filter(
        (action) => action.group === group.id && action.keys && action.keys.length > 0 && (desktop || !action.desktopOnly),
      ),
    }))
    .filter((group) => group.actions.length > 0);
}

// ---------------------------------------------------------------------------------------
// Formatting

const KEY_NAMES: Record<string, string> = {
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
  Escape: "Esc",
  ContextMenu: "≣",
  "-": "−",
};

/** Splits "Mod-Shift-N" into its keys; a trailing "-" is the minus key ("Mod--"). */
export function splitShortcut(shortcut: string): string[] {
  return shortcut.split(/-(?=.)/);
}

/** One key as shown to the user, with macOS symbols on macOS. */
export function formatKey(key: string, mac = isMac): string {
  if (key === "Mod") return mac ? "⌘" : "Ctrl";
  if (key === "Alt") return mac ? "⌥" : "Alt";
  if (key === "Shift") return mac ? "⇧" : "Shift";
  if (key === "Ctrl") return mac ? "⌃" : "Ctrl";
  if (key === "Enter" && mac) return "↩";
  if (KEY_NAMES[key]) return KEY_NAMES[key];
  // Not the locale version: key names are Latin, so `i` must not become `İ`.
  return key.length === 1 ? key.toUpperCase() : key;
}

/** The keys of a shortcut as shown to the user, one entry per key (for `<kbd>` lists). */
export function shortcutKeys(shortcut: string, mac = isMac): string[] {
  return splitShortcut(shortcut).map((key) => formatKey(key, mac));
}

/** A shortcut as one string: "Ctrl+Shift+F", or "⌘⇧F" on macOS. */
export function formatShortcut(shortcut: string, mac = isMac): string {
  return shortcutKeys(shortcut, mac).join(mac ? "" : "+");
}

/** The first shortcut of an action as one string, for menu hints and tooltips. */
export function actionHint(id: ActionId, mac = isMac): string | undefined {
  const first = actionById(id).keys?.[0];
  return first ? formatShortcut(first, mac) : undefined;
}

// ---------------------------------------------------------------------------------------
// Matching key presses

type KeyEventLike = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"> & { isComposing?: boolean };

/** True when `event` presses `shortcut`. Modifiers must match exactly. */
export function matchesShortcut(event: KeyEventLike, shortcut: string, mac = isMac): boolean {
  if (event.isComposing) return false;
  const parts = splitShortcut(shortcut);
  const key = parts[parts.length - 1]!;
  const mods = new Set(parts.slice(0, -1));
  const mod = mac ? event.metaKey : event.ctrlKey;
  const other = mac ? event.ctrlKey : event.metaKey;
  if (mod !== mods.has("Mod") || event.altKey !== mods.has("Alt") || other !== mods.has("Ctrl")) return false;

  if (/^[A-Za-z]$/.test(key)) {
    if (event.shiftKey !== mods.has("Shift")) return false;
    // Layouts without Latin letters report another character; fall back to the physical key.
    const typed = event.key.toLowerCase();
    const letter = /^[a-z]$/.test(typed) ? typed : /^Key([A-Z])$/.exec(event.code)?.[1]?.toLowerCase();
    return letter === key.toLowerCase();
  }
  // Punctuation needs Shift on some layouts (Turkish types "/" with Shift+7), so Shift only
  // counts when the shortcut asks for it.
  const punctuation = key.length === 1 && !/[0-9]/.test(key);
  if (mods.has("Shift") ? !event.shiftKey : event.shiftKey && !punctuation) return false;
  if (key === "Space") return event.key === " ";
  return event.key === key;
}

/** True when `event` presses any of the action's shortcuts. */
export function matchesAction(event: KeyEventLike, id: ActionId, mac = isMac): boolean {
  return (actionById(id).keys ?? []).some((shortcut) => matchesShortcut(event, shortcut, mac));
}

// ---------------------------------------------------------------------------------------
// Matching palette text

export type CommandMatch<T extends { labelKey: MessageKey; keywords?: readonly string[] }> = { action: T; score: number };

/**
 * Ranks `actions` against `query`: every word of the query must start a word of the label or
 * a keyword, or (for the label) appear inside it. A match at the label's start ranks first,
 * then at a label word, then in a keyword. An empty query keeps every action in its order.
 */
export function matchCommands<T extends { labelKey: MessageKey; keywords?: readonly string[] }>(
  query: string,
  actions: readonly T[],
  translate: (key: MessageKey) => string,
): T[] {
  const words = foldText(query.normalize("NFC")).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...actions];
  const scored: CommandMatch<T>[] = [];
  for (const action of actions) {
    const label = foldText(translate(action.labelKey).normalize("NFC"));
    const labelWords = label.split(/[\s\-/,.()“”"']+/).filter(Boolean);
    const keywords = (action.keywords ?? []).flatMap((k) => foldText(k).split(/\s+/));
    let score = 0;
    let matched = true;
    for (const word of words) {
      if (label.startsWith(word)) score += 4;
      else if (labelWords.some((w) => w.startsWith(word))) score += 3;
      else if (keywords.some((k) => k.startsWith(word))) score += 2;
      else if (label.includes(word)) score += 1;
      else {
        matched = false;
        break;
      }
    }
    if (matched) scored.push({ action, score });
  }
  // Stable: equal scores keep the registry order.
  return scored.sort((a, b) => b.score - a.score).map((m) => m.action);
}
