import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { blockNotePageFixture } from "./fixtures/blocknote-page";
import { addOption, addProperty, addView, initDatabase, readProperties, readRows, readViews, setDueProperty, setValue, updateView, readDatabaseSettings } from "./database";
import { extractPageText } from "./page-text";
import { copyContent, copyDatabaseSchema, templateTreeIds } from "./templates";
import { childrenOf, createPage, movePage, readPages, setTemplate } from "./workspace";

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

describe("copyContent", () => {
  it("copies a BlockNote page into an empty doc", () => {
    const from = fixtureDoc();
    const to = new Y.Doc();
    copyContent(from, to);
    expect(textOf(to)).toBe(textOf(from));
    expect(textOf(to)).toContain("Şirket planı");
  });

  it("produces an independent copy", () => {
    const from = fixtureDoc();
    const to = new Y.Doc();
    copyContent(from, to);
    const before = textOf(from);
    const copyText = to.getXmlFragment("content").createTreeWalker((n) => n instanceof Y.XmlText);
    const node = copyText.next().value as Y.XmlText;
    node.insert(0, "EDITED ");
    expect(textOf(to)).toContain("EDITED ");
    expect(textOf(from)).toBe(before);
    // Original edits do not leak into the copy either.
    const fromNode = from.getXmlFragment("content").createTreeWalker((n) => n instanceof Y.XmlText).next().value as Y.XmlText;
    fromNode.insert(0, "ORIGINAL ");
    expect(textOf(to)).not.toContain("ORIGINAL");
  });

  it("survives a round trip through the binary state", () => {
    const to = new Y.Doc();
    copyContent(fixtureDoc(), to);
    const again = new Y.Doc();
    Y.applyUpdate(again, Y.encodeStateAsUpdate(to));
    expect(textOf(again)).toBe(textOf(to));
  });

  it("does nothing for an empty source and throws for a non-empty target", () => {
    const to = new Y.Doc();
    copyContent(new Y.Doc(), to);
    expect(to.getXmlFragment("content").length).toBe(0);
    expect(() => copyContent(fixtureDoc(), fixtureDoc())).toThrow();
  });
});

describe("copyDatabaseSchema", () => {
  function sourceDb() {
    const doc = new Y.Doc();
    initDatabase(doc, { template: "kanban" });
    const props = readProperties(doc);
    const priority = props.find((p) => p.name === "Priority")!;
    const due = props.find((p) => p.name === "Due")!;
    const tags = addProperty(doc, { name: "Extra", type: "multiSelect" });
    addOption(doc, tags, { name: "x" });
    const table = readViews(doc).find((v) => v.type === "table")!;
    updateView(doc, table.id, {
      hiddenProperties: [tags],
      filters: [{ id: "f1", propertyId: priority.id, op: "isAnyOf", value: [priority.options![0]!.id] }],
      sorts: [{ propertyId: due.id, direction: "desc" }],
    });
    addView(doc, { name: "Third", type: "table" });
    setDueProperty(doc, due.id);
    setValue(doc, "row1", priority.id, priority.options![0]!.id);
    return doc;
  }

  it("copies properties, views and settings with their ids, but no rows", () => {
    const from = sourceDb();
    const to = new Y.Doc();
    copyDatabaseSchema(from, to);
    expect(readProperties(to)).toEqual(readProperties(from));
    expect(readViews(to)).toEqual(readViews(from));
    expect(readDatabaseSettings(to)).toEqual(readDatabaseSettings(from));
    expect(readRows(from).size).toBe(1);
    expect(readRows(to).size).toBe(0);
  });

  it("is independent of the source", () => {
    const from = sourceDb();
    const to = new Y.Doc();
    copyDatabaseSchema(from, to);
    const prop = readProperties(to).find((p) => p.name === "Priority")!;
    addOption(to, prop.id, { name: "Urgent" });
    expect(readProperties(from).find((p) => p.name === "Priority")!.options).toHaveLength(3);
    expect(readProperties(to).find((p) => p.name === "Priority")!.options).toHaveLength(4);
  });

  it("throws when the target is not empty", () => {
    const to = new Y.Doc();
    initDatabase(to, { template: "empty" });
    expect(() => copyDatabaseSchema(sourceDb(), to)).toThrow();
  });
});

describe("template pages", () => {
  it("flags pages as templates and hides them from childrenOf by default", () => {
    const doc = new Y.Doc();
    const normal = createPage(doc, { title: "n", parentId: null, kind: "page", createdBy: "u" });
    const tpl = createPage(doc, { title: "t", parentId: null, kind: "page", createdBy: "u", isTemplate: true });
    const pages = readPages(doc);
    expect(pages.find((p) => p.id === tpl)?.isTemplate).toBe(true);
    expect(pages.find((p) => p.id === normal)?.isTemplate).toBeUndefined();
    expect(childrenOf(pages, null).map((p) => p.id)).toEqual([normal]);
    expect(childrenOf(pages, null, { includeTemplates: true }).map((p) => p.id)).toEqual([normal, tpl]);
  });

  it("setTemplate toggles the flag", () => {
    const doc = new Y.Doc();
    const id = createPage(doc, { parentId: null, kind: "page", createdBy: "u" });
    setTemplate(doc, id, true);
    expect(readPages(doc)[0]?.isTemplate).toBe(true);
    setTemplate(doc, id, false);
    expect(readPages(doc)[0]?.isTemplate).toBeUndefined();
  });

  it("keeps ranks consistent between templates and pages when moving", () => {
    const doc = new Y.Doc();
    const a = createPage(doc, { parentId: null, kind: "page", createdBy: "u" });
    const t = createPage(doc, { parentId: null, kind: "page", createdBy: "u", isTemplate: true });
    const b = createPage(doc, { parentId: null, kind: "page", createdBy: "u" });
    movePage(doc, b, { parentId: null, afterId: a });
    const ranks = Object.fromEntries(readPages(doc).map((p) => [p.id, p.rank]));
    expect(ranks[a]! < ranks[b]!).toBe(true);
    expect(ranks[b]! < ranks[t]!).toBe(true);
  });

  it("templateTreeIds includes sub-pages of templates", () => {
    const doc = new Y.Doc();
    const normal = createPage(doc, { parentId: null, kind: "page", createdBy: "u" });
    const tpl = createPage(doc, { parentId: null, kind: "page", createdBy: "u", isTemplate: true });
    const child = createPage(doc, { parentId: tpl, kind: "page", createdBy: "u" });
    const grandchild = createPage(doc, { parentId: child, kind: "page", createdBy: "u" });
    expect(templateTreeIds(readPages(doc))).toEqual(new Set([tpl, child, grandchild]));
    expect(templateTreeIds(readPages(doc)).has(normal)).toBe(false);
  });
});

describe("copyContent mentions", () => {
  it("gives copied mentions new ids and the copier as author", () => {
    const from = new Y.Doc();
    const paragraph = new Y.XmlElement("paragraph");
    from.getXmlFragment("content").insert(0, [paragraph]);
    const mention = new Y.XmlElement("mention");
    paragraph.insert(0, [new Y.XmlText("Hi "), mention]);
    mention.setAttribute("kind", "person");
    mention.setAttribute("id", "42");
    mention.setAttribute("mentionId", "old");
    mention.setAttribute("by", "1");
    mention.setAttribute("at", 5 as unknown as string);

    const to = new Y.Doc();
    copyContent(from, to, { by: "2", at: 99 });
    const [copied] = extractPageText(to.getXmlFragment("content")).mentions;
    expect(copied).toMatchObject({ kind: "person", id: "42", by: "2", at: 99 });
    expect(copied?.mentionId).not.toBe("old");
    expect(extractPageText(from.getXmlFragment("content")).mentions[0]?.mentionId).toBe("old");
  });
});
