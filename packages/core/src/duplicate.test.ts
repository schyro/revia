import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { blockNotePageFixture } from "./fixtures/blocknote-page";
import { addOption, addProperty, initDatabase, readProperties, readRows, readViews, setValue } from "./database";
import { copyDatabaseRows, copyTitle, duplicatePageEntries, hasSubpages } from "./duplicate";
import { compareRank } from "./order";
import { extractPageText } from "./page-text";
import { copyContent, copyDatabaseSchema } from "./templates";
import { childrenOf, createPage, readPages, setTemplate, updatePage } from "./workspace";

declare const atob: (data: string) => string;

function fixtureDoc(): Y.Doc {
  const binary = atob(blockNotePageFixture);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, bytes);
  return doc;
}

const textOf = (doc: Y.Doc) => extractPageText(doc.getXmlFragment("content")).text;
const by = "user";

function page(doc: Y.Doc, input: { title?: string; parentId?: string | null; kind?: "page" | "database"; folder?: boolean }) {
  return createPage(doc, { title: input.title ?? "", parentId: input.parentId ?? null, kind: input.kind ?? "page", createdBy: "author", ...(input.folder ? { folder: true } : {}) });
}

const get = (doc: Y.Doc, id: string) => readPages(doc).find((p) => p.id === id)!;

describe("duplicatePageEntries", () => {
  it("places the copy between the original and its next sibling", () => {
    const doc = new Y.Doc();
    const a = page(doc, { title: "A" });
    const b = page(doc, { title: "B" });
    const { id } = duplicatePageEntries(doc, a, { includeSubpages: false, createdBy: by });
    const copy = get(doc, id);
    expect(compareRank(get(doc, a).rank, copy.rank)).toBe(-1);
    expect(compareRank(copy.rank, get(doc, b).rank)).toBe(-1);
    expect(childrenOf(readPages(doc), null).map((p) => p.title)).toEqual(["A", "A (copy)", "B"]);
    expect(copy).toMatchObject({ parentId: null, kind: "page", createdBy: by, archived: false });
  });

  it("places the copy after the last sibling, also inside a parent", () => {
    const doc = new Y.Doc();
    const parent = page(doc, { title: "P" });
    page(doc, { title: "first", parentId: parent });
    const last = page(doc, { title: "last", parentId: parent });
    const { id } = duplicatePageEntries(doc, last, { includeSubpages: false, createdBy: by });
    expect(get(doc, id).parentId).toBe(parent);
    expect(childrenOf(readPages(doc), parent).map((p) => p.title)).toEqual(["first", "last", "last (copy)"]);
  });

  it("copies sub-pages only with includeSubpages, skipping archived ones", () => {
    const doc = new Y.Doc();
    const root = page(doc, { title: "Root" });
    const child = page(doc, { title: "Child", parentId: root });
    page(doc, { title: "Grandchild", parentId: child });
    const archived = page(doc, { title: "Old", parentId: root });
    updatePage(doc, archived, { archived: true });

    expect(hasSubpages(readPages(doc), root)).toBe(true);
    expect(hasSubpages(readPages(doc), archived)).toBe(false);

    const only = duplicatePageEntries(doc, root, { includeSubpages: false, createdBy: by });
    expect(only.copies).toHaveLength(1);
    expect(childrenOf(readPages(doc), only.id, { includeArchived: true })).toHaveLength(0);

    const all = duplicatePageEntries(doc, root, { includeSubpages: true, createdBy: by });
    expect(all.copies.map((c) => get(doc, c.newId).title)).toEqual(["Root (copy)", "Child", "Grandchild"]);
    const childCopy = all.idMap.get(child)!;
    expect(get(doc, childCopy).parentId).toBe(all.id);
    expect(childrenOf(readPages(doc), childCopy).map((p) => p.title)).toEqual(["Grandchild"]);
    // The originals are untouched.
    expect(childrenOf(readPages(doc), root).map((p) => p.title)).toEqual(["Child"]);
  });

  it("keeps icons, flags and unknown fields, and resets history fields", () => {
    const doc = new Y.Doc();
    const folder = page(doc, { title: "F", folder: true });
    updatePage(doc, folder, { iconName: "star", color: "blue" });
    const entry = doc.getMap<Y.Map<unknown>>("pages").get(folder)!;
    entry.set("futureField", { a: 1 });
    entry.set("updatedAt", 123);
    const { id, copies } = duplicatePageEntries(doc, folder, { includeSubpages: false, createdBy: by });
    const copy = doc.getMap<Y.Map<unknown>>("pages").get(id)!;
    expect(copy.get("folder")).toBe(true);
    expect(copy.get("iconName")).toBe("star");
    expect(copy.get("color")).toBe("blue");
    expect(copy.get("futureField")).toEqual({ a: 1 });
    expect(copy.has("updatedAt")).toBe(false);
    expect(copies[0]).toMatchObject({ hasContent: false });

    const template = page(doc, { title: "T" });
    setTemplate(doc, template, true);
    expect(get(doc, duplicatePageEntries(doc, template, { includeSubpages: false, createdBy: by }).id).isTemplate).toBe(true);
  });

  it("titles the copy", () => {
    expect(copyTitle("Plan")).toBe("Plan (copy)");
    expect(copyTitle("")).toBe("Untitled (copy)");
  });

  it("is one transaction, so one undo step removes the whole copy", () => {
    const doc = new Y.Doc();
    const root = page(doc, { title: "Root" });
    page(doc, { title: "Child", parentId: root });
    const origin = {};
    const undo = new Y.UndoManager(doc.getMap("pages"), { trackedOrigins: new Set([origin]) });
    doc.transact(() => duplicatePageEntries(doc, root, { includeSubpages: true, createdBy: by }), origin);
    expect(readPages(doc)).toHaveLength(4);
    undo.undo();
    expect(readPages(doc)).toHaveLength(2);
  });
});

describe("duplicating content", () => {
  it("gives the copy an independent page doc", () => {
    const doc = new Y.Doc();
    const source = page(doc, { title: "Doc" });
    const { copies } = duplicatePageEntries(doc, source, { includeSubpages: false, createdBy: by });
    expect(copies[0]).toMatchObject({ sourceId: source, kind: "page", hasContent: true });

    const from = fixtureDoc();
    const to = new Y.Doc();
    copyContent(from, to);
    const before = textOf(from);
    expect(textOf(to)).toBe(before);
    const node = to.getXmlFragment("content").createTreeWalker((n) => n instanceof Y.XmlText).next().value as Y.XmlText;
    node.insert(0, "EDITED ");
    expect(textOf(to)).toContain("EDITED ");
    expect(textOf(from)).toBe(before);
  });

  it("copies a database with its rows under new ids, independent of the original", () => {
    const ws = new Y.Doc();
    const db = page(ws, { title: "Tasks", kind: "database" });
    const row1 = page(ws, { title: "Row 1", parentId: db });
    const row2 = page(ws, { title: "Row 2", parentId: db });
    const archivedRow = page(ws, { title: "Gone", parentId: db });
    updatePage(ws, archivedRow, { archived: true });
    const rowTemplate = page(ws, { title: "Tpl", parentId: db });
    setTemplate(ws, rowTemplate, true);
    const rowChild = page(ws, { title: "Row sub-page", parentId: row1 });

    const from = new Y.Doc();
    initDatabase(from, { template: "kanban" });
    const tags = addProperty(from, { name: "Tags", type: "multiSelect" });
    const option = addOption(from, tags, { name: "x" });
    setValue(from, row1, tags, [option]);
    setValue(from, row2, tags, []);
    setValue(from, archivedRow, tags, [option]);
    setValue(from, rowTemplate, tags, [option]);

    // Rows are always copied; their sub-pages follow the option.
    expect(hasSubpages(readPages(ws), db)).toBe(true);
    const result = duplicatePageEntries(ws, db, { includeSubpages: false, createdBy: by });
    expect(result.idMap.has(row1) && result.idMap.has(row2) && result.idMap.has(rowTemplate)).toBe(true);
    expect(result.idMap.has(archivedRow)).toBe(false);
    expect(result.idMap.has(rowChild)).toBe(false);
    expect(get(ws, result.idMap.get(rowTemplate)!).isTemplate).toBe(true);
    expect(get(ws, result.idMap.get(row1)!).parentId).toBe(result.id);

    const to = new Y.Doc();
    copyDatabaseSchema(from, to);
    copyDatabaseRows(from, to, result.idMap);
    expect(readProperties(to)).toEqual(readProperties(from));
    expect(readViews(to)).toEqual(readViews(from));
    const rows = readRows(to);
    expect([...rows.keys()].sort()).toEqual([result.idMap.get(row1), result.idMap.get(row2), result.idMap.get(rowTemplate)].sort());
    const newRow1 = result.idMap.get(row1)!;
    expect(rows.get(newRow1)).toEqual(readRows(from).get(row1));

    // Editing the copy leaves the original alone, and the other way round.
    setValue(to, newRow1, tags, []);
    expect(readRows(from).get(row1)!.values[tags]).toEqual([option]);
    setValue(from, row2, tags, [option]);
    expect(readRows(to).get(result.idMap.get(row2)!)!.values[tags]).toEqual([]);
  });

  it("copies sub-pages of database rows with includeSubpages", () => {
    const ws = new Y.Doc();
    const db = page(ws, { title: "Tasks", kind: "database" });
    const row = page(ws, { title: "Row", parentId: db });
    const sub = page(ws, { title: "Sub", parentId: row });
    const result = duplicatePageEntries(ws, db, { includeSubpages: true, createdBy: by });
    expect(get(ws, result.idMap.get(sub)!).parentId).toBe(result.idMap.get(row));
  });
});
