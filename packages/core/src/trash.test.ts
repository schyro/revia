import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { childrenOf, createPage, readPages, updatePage } from "./workspace";
import {
  archiveItems,
  clearDatabaseDoc,
  clearPageDoc,
  DEFAULT_IMAGE_RETENTION_DAYS,
  DEFAULT_TRASH_RETENTION_DAYS,
  imageRetentionDays,
  setImageRetentionDays,
  expiredTrashItems,
  hiddenTreeIds,
  inactiveTreeIds,
  purgeSet,
  readWorkspaceSettings,
  removePages,
  restoreFromArchive,
  restoreFromTrash,
  setTrashRetentionDays,
  trashedTreeIds,
  trashItems,
  trashPage,
  trashRetentionDays,
} from "./trash";
import { addProperty, initDatabase, moveRow, readProperties, readRows } from "./database";

const DAY = 24 * 60 * 60 * 1000;

const make = (doc: Y.Doc, title: string, parentId: string | null = null, kind: "page" | "database" = "page") =>
  createPage(doc, { title, parentId, kind, createdBy: "u1" });

const page = (doc: Y.Doc, id: string) => readPages(doc).find((p) => p.id === id);

describe("trashPage", () => {
  it("marks the page, archives it for older clients, and hides its subtree", () => {
    const doc = new Y.Doc();
    const a = make(doc, "a");
    const child = make(doc, "child", a);
    trashPage(doc, a, { by: "u2", at: 1000 });
    expect(page(doc, a)).toMatchObject({ archived: true, deletedAt: 1000, deletedBy: "u2", archivedBeforeTrash: false });
    expect(childrenOf(readPages(doc), null)).toEqual([]);
    expect(trashedTreeIds(readPages(doc))).toEqual(new Set([a, child]));
    expect(trashItems(readPages(doc)).map((p) => p.id)).toEqual([a]);
  });

  it("does not overwrite an earlier trash mark", () => {
    const doc = new Y.Doc();
    const a = make(doc, "a");
    trashPage(doc, a, { by: "u1", at: 1 });
    trashPage(doc, a, { by: "u2", at: 2 });
    expect(page(doc, a)).toMatchObject({ deletedAt: 1, deletedBy: "u1" });
  });

  it("lists only the topmost trashed pages, newest first", () => {
    const doc = new Y.Doc();
    const a = make(doc, "a");
    const child = make(doc, "child", a);
    const b = make(doc, "b");
    trashPage(doc, child, { by: "u1", at: 1 });
    trashPage(doc, b, { by: "u1", at: 2 });
    expect(trashItems(readPages(doc)).map((p) => p.id)).toEqual([b, child]);
    trashPage(doc, a, { by: "u1", at: 3 });
    expect(trashItems(readPages(doc)).map((p) => p.id)).toEqual([a, b]);
  });
});

describe("restore", () => {
  it("puts a trashed page back where it was", () => {
    const doc = new Y.Doc();
    const a = make(doc, "a");
    const child = make(doc, "child", a);
    trashPage(doc, child, { by: "u1", at: 1 });
    restoreFromTrash(doc, child);
    const restored = page(doc, child)!;
    expect(restored).toMatchObject({ parentId: a, archived: false });
    expect(restored.deletedAt).toBeUndefined();
    expect(restored.deletedBy).toBeUndefined();
    expect(restored.archivedBeforeTrash).toBeUndefined();
  });

  it("returns a page trashed from the Archive to the Archive", () => {
    const doc = new Y.Doc();
    const a = make(doc, "a");
    updatePage(doc, a, { archived: true });
    trashPage(doc, a, { by: "u1", at: 1 });
    expect(archiveItems(readPages(doc))).toEqual([]);
    restoreFromTrash(doc, a);
    expect(archiveItems(readPages(doc)).map((p) => p.id)).toEqual([a]);
  });

  it("moves a page to the top level when its parent is gone or hidden", () => {
    const doc = new Y.Doc();
    const a = make(doc, "a");
    const b = make(doc, "b");
    const child = make(doc, "child", a);
    const orphan = make(doc, "orphan", b);
    updatePage(doc, child, { archived: true });
    updatePage(doc, a, { archived: true });
    restoreFromArchive(doc, child);
    expect(page(doc, child)?.parentId).toBeNull();

    trashPage(doc, orphan, { by: "u1", at: 1 });
    removePages(doc, [b]);
    restoreFromTrash(doc, orphan);
    expect(page(doc, orphan)?.parentId).toBeNull();
    expect(childrenOf(readPages(doc), null).map((p) => p.title)).toEqual(["child", "orphan"]);
  });

  it("keeps a row in its archived database", () => {
    const doc = new Y.Doc();
    const db = make(doc, "db", null, "database");
    const row = make(doc, "row", db);
    trashPage(doc, row, { by: "u1", at: 1 });
    updatePage(doc, db, { archived: true });
    restoreFromTrash(doc, row);
    expect(page(doc, row)?.parentId).toBe(db);
  });
});

describe("archiveItems and inactiveTreeIds", () => {
  it("lists archived pages outside the Trash", () => {
    const doc = new Y.Doc();
    const a = make(doc, "b-archived");
    const b = make(doc, "a-archived");
    const c = make(doc, "trashed");
    const d = make(doc, "inside trash", c);
    for (const id of [a, b, d]) updatePage(doc, id, { archived: true });
    trashPage(doc, c, { by: "u1", at: 1 });
    expect(archiveItems(readPages(doc)).map((p) => p.id)).toEqual([b, a]);
    expect(inactiveTreeIds(readPages(doc))).toEqual(new Set([a, b, c, d]));
  });
});

describe("hiddenTreeIds", () => {
  it("covers template trees and trashed trees", () => {
    const doc = new Y.Doc();
    const template = createPage(doc, { title: "t", parentId: null, kind: "page", createdBy: "u1", isTemplate: true });
    const inTemplate = make(doc, "in template", template);
    const trashed = make(doc, "trashed");
    const inTrash = make(doc, "in trash", trashed);
    const live = make(doc, "live");
    trashPage(doc, trashed, { by: "u1", at: 1 });
    const hidden = hiddenTreeIds(readPages(doc));
    expect(hidden).toEqual(new Set([template, inTemplate, trashed, inTrash]));
    expect(hidden.has(live)).toBe(false);
  });
});

describe("retention and purge", () => {
  it("defaults to 30 days and can be changed or turned off", () => {
    const doc = new Y.Doc();
    expect(trashRetentionDays(readWorkspaceSettings(doc))).toBe(DEFAULT_TRASH_RETENTION_DAYS);
    setTrashRetentionDays(doc, 7);
    expect(trashRetentionDays(readWorkspaceSettings(doc))).toBe(7);
    setTrashRetentionDays(doc, null);
    expect(trashRetentionDays(readWorkspaceSettings(doc))).toBeNull();
    expect(() => setTrashRetentionDays(doc, 0)).toThrow();
  });

  it("falls back to the default for invalid stored values and keeps unknown settings", () => {
    const doc = new Y.Doc();
    doc.getMap("settings").set("trashRetentionDays", "soon");
    doc.getMap("settings").set("future", 1);
    const settings = readWorkspaceSettings(doc);
    expect(trashRetentionDays(settings)).toBe(DEFAULT_TRASH_RETENTION_DAYS);
    expect(settings).toMatchObject({ future: 1 });
  });

  it("keeps unused images 30 days unless a valid choice is stored", () => {
    const doc = new Y.Doc();
    expect(imageRetentionDays(readWorkspaceSettings(doc))).toBe(DEFAULT_IMAGE_RETENTION_DAYS);
    setImageRetentionDays(doc, 1);
    expect(imageRetentionDays(readWorkspaceSettings(doc))).toBe(1);
    doc.getMap("settings").set("imageRetentionDays", 2);
    expect(imageRetentionDays(readWorkspaceSettings(doc))).toBe(DEFAULT_IMAGE_RETENTION_DAYS);
    expect(() => setImageRetentionDays(doc, 90)).toThrow();
  });

  it("finds expired items", () => {
    const doc = new Y.Doc();
    const old = make(doc, "old");
    const fresh = make(doc, "fresh");
    const now = 100 * DAY;
    trashPage(doc, old, { by: "u1", at: now - 31 * DAY });
    trashPage(doc, fresh, { by: "u1", at: now - 29 * DAY });
    expect(expiredTrashItems(readPages(doc), now, 30).map((p) => p.id)).toEqual([old]);
    expect(expiredTrashItems(readPages(doc), now, null)).toEqual([]);
  });

  it("purges a page with its whole subtree, idempotently and across clients", () => {
    const a = new Y.Doc();
    const root = make(a, "root");
    const child = make(a, "child", root);
    const grandchild = make(a, "grandchild", child);
    const keep = make(a, "keep");
    trashPage(a, root, { by: "u1", at: 1 });
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));

    const ids = purgeSet(readPages(a), [root]).map((p) => p.id);
    expect(new Set(ids)).toEqual(new Set([root, child, grandchild]));
    removePages(a, ids);
    removePages(b, ids);
    removePages(b, ids);
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(readPages(a).map((p) => p.id)).toEqual([keep]);
    expect(readPages(b).map((p) => p.id)).toEqual([keep]);
  });

  it("clears page and database docs", () => {
    const pageDoc = new Y.Doc();
    const paragraph = new Y.XmlElement("paragraph");
    paragraph.insert(0, [new Y.XmlText("secret")]);
    pageDoc.getXmlFragment("content").insert(0, [paragraph]);
    clearPageDoc(pageDoc);
    expect(pageDoc.getXmlFragment("content").length).toBe(0);

    const dbDoc = new Y.Doc();
    initDatabase(dbDoc, { template: "kanban" });
    addProperty(dbDoc, { name: "Extra", type: "text" });
    moveRow(dbDoc, "row", {});
    clearDatabaseDoc(dbDoc);
    expect(readProperties(dbDoc)).toEqual([]);
    expect(readRows(dbDoc).size).toBe(0);
  });
});
