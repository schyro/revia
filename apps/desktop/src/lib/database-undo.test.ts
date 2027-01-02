import { beforeEach, describe, expect, test, vi } from "vitest";
import * as Y from "yjs";
import {
  addOption,
  addProperty,
  addView,
  readProperties,
  readRows,
  readViews,
  setValue,
  updateProperty,
  updateView,
} from "@revia/core";

const docs = vi.hoisted(() => ({ workspace: null as unknown as import("yjs").Doc, database: null as unknown as import("yjs").Doc }));
const release = vi.hoisted(() => vi.fn());
vi.mock("./docs", () => ({
  acquireDoc: () => ({ doc: docs.database, ready: Promise.resolve(), release }),
  syncTarget: () => null,
  useDoc: vi.fn(),
}));
vi.mock("./workspace", () => ({
  get workspaceDoc() {
    return docs.workspace;
  },
  usePages: vi.fn(),
}));
vi.mock("./session", () => ({ currentUserId: () => "local" }));
vi.mock("./i18n", () => ({ translate: (key: string) => key }));
vi.stubGlobal("navigator", { platform: "Win32" });

const { clearToasts, useToasts } = await import("./toast");
const { databaseScope, undoableRows, undoIn } = await import("./undo");
const { deleteOption, deleteProperty, deleteView } = await import("./database");

const DB = "db";
const undo = () => undoIn([databaseScope(DB)], "undo");
const redo = () => undoIn([databaseScope(DB)], "redo");
const pressUndo = async () => {
  useToasts.getState().toasts.slice(-1)[0]!.action!.run();
  await Promise.resolve();
  await Promise.resolve();
};

function fixture() {
  const doc = docs.database;
  const status = addProperty(doc, { name: "Status", type: "status" });
  const todo = addOption(doc, status, { name: "To do" });
  const done = addOption(doc, status, { name: "Done" });
  const board = addView(doc, { name: "Board", type: "board", groupBy: status });
  const table = addView(doc, { name: "Table", type: "table" });
  setValue(doc, "row", status, todo);
  const property = () => readProperties(doc).find((p) => p.id === status);
  const value = () => readRows(doc).get("row")?.values[status];
  return { doc, status, todo, done, board, table, property, value, snapshot: () => JSON.stringify(doc.toJSON()) };
}

describe("deleting parts of a database's schema", () => {
  beforeEach(() => {
    docs.workspace?.destroy();
    docs.database?.destroy();
    docs.workspace = new Y.Doc();
    docs.database = new Y.Doc();
    clearToasts();
    release.mockClear();
  });

  test("the shortcut undoes and redoes a property deletion with its references", () => {
    const { doc, property, board, status } = fixture();
    deleteProperty(DB, doc, property()!);
    expect(property()).toBeUndefined();
    undo();
    expect(property()!.options).toHaveLength(2);
    expect(readViews(doc).find((v) => v.id === board)!.groupBy).toBe(status);
    redo();
    expect(property()).toBeUndefined();
  });

  test("the toast restores only the deletion when later edits lie on top", async () => {
    const { doc, property, table } = fixture();
    deleteProperty(DB, doc, property()!);
    undoableRows(DB, doc, () => updateView(doc, table, { name: "Later" }));
    await pressUndo();
    expect(property()!.name).toBe("Status");
    expect(readViews(doc).map((v) => v.name)).toEqual(["Board", "Later"]);
    expect(release).toHaveBeenCalledOnce();
    // The restore is an entry of its own, above the later edit.
    undo();
    expect(property()).toBeUndefined();
    undo();
    expect(readViews(doc).map((v) => v.name)).toEqual(["Board", "Table"]);
    undo();
    expect(property()!.name).toBe("Status");
  });

  test("the toast restores a view", async () => {
    const { doc, board, property } = fixture();
    deleteView(DB, doc, readViews(doc).find((v) => v.id === board)!);
    undoableRows(DB, doc, () => updateProperty(doc, property()!.id, { name: "Later" }));
    await pressUndo();
    expect(readViews(doc).map((v) => v.name)).toEqual(["Board", "Table"]);
    expect(property()!.name).toBe("Later");
  });

  test("the toast restores an option and the rows that moved off it", async () => {
    const { doc, status, todo, done, property, value, table } = fixture();
    const option = property()!.options![0]!;
    deleteOption(DB, doc, status, option, done);
    expect(value()).toBe(done);
    undoableRows(DB, doc, () => updateView(doc, table, { name: "Later" }));
    await pressUndo();
    expect(value()).toBe(todo);
    expect(property()!.options!.map((o) => o.id)).toEqual([todo, done]);
  });

  test("the toast works after the database was closed and opened again", async () => {
    const { doc, property } = fixture();
    const reopened = new Y.Doc();
    deleteProperty(DB, doc, property()!);
    Y.applyUpdate(reopened, Y.encodeStateAsUpdate(doc));
    doc.destroy();
    docs.database = reopened;
    await pressUndo();
    expect(readProperties(reopened).map((p) => p.name)).toEqual(["Status"]);
  });
});
