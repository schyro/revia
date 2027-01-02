import { useEffect, useRef } from "react";
import * as Y from "yjs";
import { workspaceDoc } from "./workspace";

/**
 * App-level undo/redo for structural edits (board cards, the page tree), separate
 * from the editor's own text undo. Each history ("scope") is either one database's
 * board/table or the page tree. A scope owns one `Y.UndoManager` per doc it touches,
 * tracking only transactions that carry the scope's origin, so undo only reverts this
 * user's own changes made through `undoable()`; remote edits are never undone.
 *
 * One user action can span two docs (a new card is a page in the workspace doc and a
 * row in the database doc), so the scope keeps its own stack of entries, each naming
 * how many items it pushed onto which manager.
 */

/** History of the page tree (create, move, rename, archive pages). */
export const TREE_SCOPE = "tree";

/** History of one database's board and table views (cards: create, move, archive, rename). */
export function databaseScope(databaseId: string): string {
  return `database:${databaseId}`;
}

/** History of one whiteboard's canvas (its page doc). */
export function whiteboardScope(pageId: string): string {
  return `whiteboard:${pageId}`;
}

type Step = { manager: Y.UndoManager; count: number };
type Entry = { steps: Step[]; at: number; mergeKey?: string };
type Scope = {
  origin: { scope: string };
  managers: Map<Y.Doc, Y.UndoManager>;
  undo: Entry[];
  redo: Entry[];
};

/** Entries kept per scope. */
const LIMIT = 100;
/** Edits with the same merge key (typing a title) closer together than this form one entry. */
const MERGE_MS = 1500;

const scopes = new Map<string, Scope>();

function scopeFor(id: string): Scope {
  let scope = scopes.get(id);
  if (!scope) {
    scope = { origin: { scope: id }, managers: new Map(), undo: [], redo: [] };
    scopes.set(id, scope);
  }
  return scope;
}

/** Drops a scope's whole history. Its entries may span the doc that went away. */
function resetScope(scope: Scope) {
  for (const manager of scope.managers.values()) manager.clear();
  scope.undo = [];
  scope.redo = [];
}

function managerFor(scope: Scope, doc: Y.Doc): Y.UndoManager {
  let manager = scope.managers.get(doc);
  if (!manager) {
    const created = new Y.UndoManager(doc, { captureTimeout: 0, trackedOrigins: new Set([scope.origin]) });
    scope.managers.set(doc, created);
    doc.once("destroy", () => {
      created.destroy();
      scope.managers.delete(doc);
      resetScope(scope);
    });
    manager = created;
  }
  return manager;
}

/**
 * Runs `fn` as one undoable action in `scopeId`. Every change `fn` makes to `docs`
 * (also through helpers that open their own transactions, which join these) is
 * recorded. Changes to other docs are not. With `mergeKey`, an action right after one
 * with the same key joins it, so typing a title undoes as a whole.
 */
export function undoable<T>(scopeId: string, docs: Y.Doc[], fn: () => T, opts: { mergeKey?: string } = {}): T {
  const scope = scopeFor(scopeId);
  const tracked = docs.map((doc) => {
    const manager = managerFor(scope, doc);
    return { doc, manager, before: manager.undoStack.length };
  });

  let result!: T;
  const run = (index: number) => {
    const next = tracked[index];
    if (!next) {
      result = fn();
      return;
    }
    next.doc.transact(() => run(index + 1), scope.origin);
  };
  run(0);

  const steps = tracked
    .map(({ manager, before }) => ({ manager, count: manager.undoStack.length - before }))
    .filter((step) => step.count > 0);
  if (steps.length === 0) return result;

  const now = Date.now();
  const top = scope.undo[scope.undo.length - 1];
  if (opts.mergeKey && top && top.mergeKey === opts.mergeKey && now - top.at < MERGE_MS) {
    for (const step of steps) {
      const same = top.steps.find((s) => s.manager === step.manager);
      if (same) same.count += step.count;
      else top.steps.push(step);
    }
    top.at = now;
  } else {
    scope.undo.push({ steps, at: now, ...(opts.mergeKey ? { mergeKey: opts.mergeKey } : {}) });
    if (scope.undo.length > LIMIT) {
      const dropped = scope.undo.shift()!;
      for (const step of dropped.steps) step.manager.undoStack.splice(0, step.count);
    }
  }
  // A new action makes the redo history meaningless; the managers clear theirs too.
  scope.redo = [];
  return result;
}

/** `undoable` in the page tree's history (workspace doc only). */
export function undoableTree<T>(fn: () => T, opts?: { mergeKey?: string }): T {
  return undoable(TREE_SCOPE, [workspaceDoc], fn, opts);
}

/** `undoable` in a database's history: its rows' pages (workspace doc) and its database doc. */
export function undoableRows<T>(databaseId: string, doc: Y.Doc, fn: () => T, opts?: { mergeKey?: string }): T {
  return undoable(databaseScope(databaseId), [workspaceDoc, doc], fn, opts);
}

function replay(scope: Scope, direction: "undo" | "redo"): boolean {
  const from = direction === "undo" ? scope.undo : scope.redo;
  const to = direction === "undo" ? scope.redo : scope.undo;
  const entry = from.pop();
  if (!entry) return false;
  const source = direction === "undo" ? "undoStack" : "redoStack";
  const target = direction === "undo" ? "redoStack" : "undoStack";
  const replayed: Step[] = [];
  for (const step of direction === "undo" ? [...entry.steps].reverse() : entry.steps) {
    const { manager } = step;
    // Y.UndoManager skips items that no longer change anything (a remote edit removed
    // what they touched) and would then pop older items of other entries. Hide those.
    const hidden = manager[source].splice(0, Math.max(0, manager[source].length - step.count));
    const before = manager[target].length;
    try {
      while (manager[source].length > 0) manager[direction]();
    } finally {
      manager[source].unshift(...hidden);
    }
    // Items that changed nothing push no counterpart, so count what was pushed.
    const count = manager[target].length - before;
    if (count > 0) replayed.push({ manager, count });
  }
  // A replayed entry never merges with a following edit.
  if (replayed.length > 0) to.push({ steps: direction === "undo" ? replayed.reverse() : replayed, at: Date.now() });
  return true;
}

/**
 * Runs `action` and returns a function that undoes what it recorded in `scopeId`, or
 * null when it recorded nothing. That function does nothing and returns false unless the
 * recorded entry is still the latest one there.
 */
export function recordedUndo(scopeId: string, action: () => void): (() => boolean) | null {
  const top = () => {
    const stack = scopes.get(scopeId)?.undo;
    return stack?.[stack.length - 1];
  };
  const before = top();
  action();
  const entry = top();
  if (!entry || entry === before) return null;
  return () => top() === entry && undoIn([scopeId], "undo");
}

/** Undoes (or redoes) the most recent entry among `scopeIds`. Returns whether anything ran. */
export function undoIn(scopeIds: string[], direction: "undo" | "redo"): boolean {
  let latest: Scope | null = null;
  for (const id of scopeIds) {
    const scope = scopes.get(id);
    const stack = direction === "undo" ? scope?.undo : scope?.redo;
    const top = stack?.[stack.length - 1];
    if (!scope || !top) continue;
    const latestStack = latest ? (direction === "undo" ? latest.undo : latest.redo) : null;
    if (!latestStack || top.at > latestStack[latestStack.length - 1]!.at) latest = scope;
  }
  return latest ? replay(latest, direction) : false;
}

const isMac = navigator.platform.toLowerCase().includes("mac");

/**
 * Whether a key event inside `target` belongs to the app's undo rather than the
 * element's own: everything except text fields and the editor, unless a text field
 * opts in with `data-app-undo` (fields bound to Yjs whose edits are recorded here).
 */
function appHandlesUndo(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return true;
  if (target.closest("[data-app-undo]")) return true;
  return !(target.isContentEditable || target.closest("input, textarea, select, [contenteditable='true']"));
}

/**
 * Whether the topmost open menu or dialog keeps the keys from the app's undo, so that data
 * behind it does not change. Menus that edit recorded data opt in with `data-app-undo` on
 * their content. Tooltips are portalled as well, but are no context of their own.
 */
function layerBlocksUndo(): boolean {
  const layers = [...document.querySelectorAll("[data-floating-ui-portal], [role='dialog']")].filter(
    (layer) => layer.childElementCount > 0 && !layer.querySelector(":scope > * > [role='tooltip']"),
  );
  const top = layers[layers.length - 1];
  return top !== undefined && !top.querySelector("[data-app-undo]");
}

/**
 * Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z (Cmd on macOS) undo and redo in the scopes the
 * current screen shows. `scopeIds` is read on every key press.
 */
export function useUndoShortcuts(scopeIds: () => string[], afterReplay?: () => void): void {
  const latest = useRef({ scopeIds, afterReplay });
  latest.current = { scopeIds, afterReplay };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(isMac ? event.metaKey : event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      const direction = key === "z" ? (event.shiftKey ? "redo" : "undo") : key === "y" && !event.shiftKey ? "redo" : null;
      if (!direction || !appHandlesUndo(event.target)) return;
      if (layerBlocksUndo()) return;
      event.preventDefault();
      const { scopeIds, afterReplay } = latest.current;
      if (undoIn(scopeIds(), direction)) afterReplay?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
