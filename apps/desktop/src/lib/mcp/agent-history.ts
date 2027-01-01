/**
 * Undo for what agents change in page content (ADR 0021). Separate from the editor's Ctrl+Z,
 * which only knows the user's own typing. One edit by a tool is one step.
 *
 * A step can only be undone while its doc stays open, because Yjs drops deleted content
 * when a doc closes. So the docs edited last are held open until the app quits, the
 * teamspace changes, or newer ones take their place.
 */
import { useCallback, useSyncExternalStore } from "react";
import * as Y from "yjs";
import { acquireDoc } from "../docs";
import { GROUP } from "./checklist";
import { tidy } from "./content";
import { MCP_ORIGIN } from "./context";

/** Pages that keep their steps. Each one also keeps its doc in memory and connected. */
const MAX_PAGES = 5;
/** Origin of the repairs after an undo: neither an agent's edit nor the user's typing. */
const TIDY_ORIGIN = "mcp-undo-tidy";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = Y.AbstractType<any>;
type Step = Y.UndoManager["undoStack"][number];
type History = {
  manager: Y.UndoManager;
  /** What agent edits and their undos have inserted since the history began. */
  inserted: Step["insertions"][];
  /** The step the user dismissed the notice for. */
  dismissed: Step | null;
  close: () => void;
};

/** Least recently edited first. */
const histories = new Map<Y.Doc, History>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

const lastStep = (history: History | undefined) => history?.manager.undoStack.slice(-1)[0] ?? null;

function historyFor(name: string, doc: Y.Doc): History {
  const known = histories.get(doc);
  if (known) return known;
  const manager = new Y.UndoManager(doc.getXmlFragment("content"), { captureTimeout: 0, trackedOrigins: new Set([MCP_ORIGIN]) });
  const { release } = acquireDoc(name);
  const close = () => {
    if (!histories.delete(doc)) return;
    doc.off("destroy", close);
    manager.destroy();
    release();
  };
  const history: History = { manager, inserted: [], dismissed: null, close };
  manager.on("stack-item-added", ({ stackItem }: { stackItem: Step }) => history.inserted.push(stackItem.insertions));
  doc.on("destroy", close);
  histories.set(doc, history);
  return history;
}

/** Runs an agent's edit of a page doc as one step that can be undone. */
export function agentContentEdit<T>(name: string, doc: Y.Doc, edit: () => T): T {
  const history = historyFor(name, doc);
  try {
    return doc.transact(edit, MCP_ORIGIN);
  } finally {
    if (lastStep(history)) {
      // Now the most recent one.
      histories.delete(doc);
      histories.set(doc, history);
      for (const oldest of [...histories.values()].slice(0, -MAX_PAGES)) {
        oldest.manager.clear();
        oldest.close();
      }
    } else {
      history.close();
    }
    notify();
  }
}

/**
 * The nodes `step` inserted that hold something an agent did not write, such as text the user
 * typed into a new paragraph. Deleting them would take that along.
 */
function nodesToKeep(history: History, step: Step): Set<Node> {
  const { doc } = history.manager;
  const removable = new Set<Y.Item>();
  doc.transact((transaction) => {
    Y.iterateDeletedStructs(transaction, step.insertions, (struct) => {
      let item: unknown = struct;
      // An item that was deleted and brought back lives on as a newer one.
      while (item instanceof Y.Item && item.redone) item = Y.getItem(doc.store, item.redone);
      if (item instanceof Y.Item && !item.deleted && item.content instanceof Y.ContentType) removable.add(item);
    });
  }, TIDY_ORIGIN);

  const byAgent = (item: Y.Item) => {
    // Yjs joins neighbouring items, so one can be partly the agent's and partly the user's.
    for (let i = 0; i < item.length; i += 1) {
      const id = Y.createID(item.id.client, item.id.clock + i);
      if (!history.inserted.some((set) => Y.isDeleted(set, id))) return false;
    }
    return true;
  };
  const keep = new Set<Node>();
  const holdsOthers = (type: Node): boolean => {
    const items: Y.Item[] = [...type._map.values()];
    for (let item = type._start; item; item = item.right) items.push(item);
    let others = false;
    for (const item of items) {
      if (item.deleted) continue;
      if (!byAgent(item)) others = true;
      if (item.content instanceof Y.ContentType && holdsOthers(item.content.type)) others = true;
    }
    if (others && type._item && removable.has(type._item)) keep.add(type);
    return others;
  };
  holdsOthers(doc.getXmlFragment("content"));
  return keep;
}

export type AgentUndo = {
  /** Blocks the agent added stay when the page was changed inside them since. */
  kept: boolean;
  /** Steps that can still be undone. */
  left: number;
};

/** Undoes the last agent edit of a page doc that still shows. Null when there is none. */
export function undoAgentEdit(doc: Y.Doc): AgentUndo | null {
  const history = histories.get(doc);
  if (!history) return null;
  const { manager } = history;
  let result: AgentUndo | null = null;
  while (!result) {
    const step = lastStep(history);
    if (!step) break;
    const keep = nodesToKeep(history, step);
    manager.deleteFilter = (item) => {
      if (item.content instanceof Y.ContentType && keep.has(item.content.type)) return false;
      for (let type = item.parent as Node | null; type; type = (type._item?.parent ?? null) as Node | null) {
        // A kept block stays whole; a kept group only holds blocks, which are judged one by one.
        if (keep.has(type) && !(type instanceof Y.XmlElement && type.nodeName === GROUP)) return false;
      }
      return true;
    };
    // Yjs goes on to the step before when this one changes nothing; hide the earlier ones.
    const earlier = manager.undoStack.splice(0, manager.undoStack.length - 1);
    let changed = false;
    try {
      changed = manager.undo() !== null;
    } finally {
      manager.undoStack.unshift(...earlier);
    }
    if (changed) doc.transact(() => tidy(doc.getXmlFragment("content")), TIDY_ORIGIN);
    if (changed || keep.size > 0) result = { kept: keep.size > 0, left: manager.undoStack.length };
  }
  if (!lastStep(history)) history.close();
  notify();
  return result;
}

/** Hides the notice until an agent edits the page again. */
export function dismissAgentEdit(doc: Y.Doc): void {
  const history = histories.get(doc);
  if (history) history.dismissed = lastStep(history);
  notify();
}

/** Whether to offer the user an undo of an agent's edit of this page doc. */
export function useAgentEdited(doc: Y.Doc): boolean {
  const subscribe = useCallback((listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, []);
  return useSyncExternalStore(subscribe, () => {
    const history = histories.get(doc);
    const step = lastStep(history);
    return step !== null && step !== history?.dismissed;
  });
}
