import { afterEach, describe, expect, test, vi } from "vitest";
import * as Y from "yjs";

const workspace = vi.hoisted(() => ({ doc: null as unknown as import("yjs").Doc }));
vi.mock("./workspace", () => ({
  get workspaceDoc() {
    return workspace.doc;
  },
}));
vi.mock("./i18n", () => ({ translate: (key: string) => key }));
vi.stubGlobal("navigator", { platform: "Win32" });

const { clearToasts, useToasts } = await import("./toast");
const { undoableTree, undoIn, TREE_SCOPE } = await import("./undo");
const { withUndoToast } = await import("./undo-toast");

function set(key: string, value: boolean) {
  workspace.doc.getMap("flags").set(key, value);
}
const get = (key: string) => workspace.doc.getMap("flags").get(key);

/** Sets `key` in the tree history with a toast; returns its Undo button. */
function remove(key: string) {
  const revert = vi.fn(() => undoableTree(() => set(key, false)));
  withUndoToast(TREE_SCOPE, key, () => undoableTree(() => set(key, true)), revert);
  return { revert, press: useToasts.getState().toasts.slice(-1)[0]!.action!.run };
}

describe("undo toast", () => {
  afterEach(() => clearToasts());

  test("undoes its own history entry", () => {
    workspace.doc = new Y.Doc();
    const a = remove("a");
    a.press();
    expect(get("a")).toBeUndefined();
    expect(a.revert).not.toHaveBeenCalled();
  });

  test("leaves a later change alone", () => {
    workspace.doc = new Y.Doc();
    const a = remove("a");
    remove("b");
    a.press();
    expect(get("a")).toBe(false);
    expect(get("b")).toBe(true);
    expect(a.revert).toHaveBeenCalledOnce();
  });

  test("undoes its entry again once it is back on top", () => {
    workspace.doc = new Y.Doc();
    const a = remove("a");
    remove("b");
    undoIn([TREE_SCOPE], "undo");
    a.press();
    expect(get("a")).toBeUndefined();
    expect(get("b")).toBeUndefined();
  });

  test("shows nothing when nothing was recorded", () => {
    workspace.doc = new Y.Doc();
    withUndoToast(TREE_SCOPE, "none", () => {}, () => {});
    expect(useToasts.getState().toasts).toHaveLength(0);
  });
});
