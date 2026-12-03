// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import * as Y from "yjs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { blocksToYXmlFragment, yXmlFragmentToBlocks } from "@blocknote/core/yjs";
import {
  assignedRows,
  createPage,
  docName,
  initDatabase,
  moveRow,
  readDatabaseSettings,
  readPages,
  readProperties,
  readRows,
  readViews,
  setDueProperty,
  updatePage,
  updateView,
  type PageMeta,
} from "@revia/core";
import { blockNotePageFixture } from "../../../../../packages/core/src/fixtures/blocknote-page";
import { headlessEditor, type HeadlessBlock } from "./headless";
import { buildExport, type ExportSource } from "./export";
import { ImportError, planImport, prepareBlocks, runImport } from "./import";

/** In-memory docs by name, standing in for the app's persisted docs. */
function docStore() {
  const docs = new Map<string, Y.Doc>();
  const get = (name: string) => {
    let doc = docs.get(name);
    if (!doc) docs.set(name, (doc = new Y.Doc()));
    return doc;
  };
  return { get, openDoc: async (name: string) => ({ doc: get(name), release: () => {} }) };
}

function fixtureBlocks(): HeadlessBlock[] {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Uint8Array.from(atob(blockNotePageFixture), (c) => c.charCodeAt(0)));
  return yXmlFragmentToBlocks(headlessEditor(), doc.getXmlFragment("content")) as HeadlessBlock[];
}

function setBlocks(doc: Y.Doc, blocks: unknown[]) {
  blocksToYXmlFragment(headlessEditor(), blocks as HeadlessBlock[], doc.getXmlFragment("content"));
}

function blocksOf(doc: Y.Doc): HeadlessBlock[] {
  return yXmlFragmentToBlocks(headlessEditor(), doc.getXmlFragment("content")) as HeadlessBlock[];
}

/** Blocks without ids, for comparing content across docs. */
function withoutIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutIds);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => key !== "id" || !("children" in (value as object)))
      .map(([key, child]) => [key, withoutIds(child)]),
  );
}

const paragraph = (content: unknown[]) => ({ type: "paragraph", content });

/**
 * A teamspace with: Root (fixture content + mentions) > Child, Folder > Grandchild, Tasks
 * (database with two rows, one with content), plus an archived page that must be skipped.
 */
function buildSource() {
  const store = docStore();
  const workspace = store.get("workspace");
  const by = "u1";
  const root = createPage(workspace, { title: "Şirket / planı", icon: "📘", parentId: null, kind: "page", createdBy: by });
  const child = createPage(workspace, { title: "Child", parentId: root, kind: "page", createdBy: by });
  const folder = createPage(workspace, { title: "Folder", parentId: root, kind: "page", folder: true, createdBy: by });
  updatePage(workspace, folder, { iconName: "folder", color: "blue" });
  const grandchild = createPage(workspace, { title: "Child", parentId: folder, kind: "page", createdBy: by });
  const archived = createPage(workspace, { title: "Old", parentId: root, kind: "page", createdBy: by });
  updatePage(workspace, archived, { archived: true });
  const database = createPage(workspace, { title: "Tasks", parentId: root, kind: "database", createdBy: by });
  const rowA = createPage(workspace, { title: "Write, \"quoted\" spec", parentId: database, kind: "page", createdBy: by });
  const rowB = createPage(workspace, { title: "Ship", parentId: database, kind: "page", createdBy: by });

  setBlocks(store.get(docName.page(root)), [
    ...fixtureBlocks(),
    paragraph([
      { type: "text", text: "See ", styles: {} },
      { type: "mention", props: { kind: "page", id: child } },
      { type: "text", text: " and ", styles: { textColor: "red" } },
      { type: "mention", props: { kind: "person", id: "42", mentionId: "m1", by: "7", at: 1700000000000 } },
    ]),
    { type: "toggleListItem", content: "Toggle", children: [paragraph(["inside"])] },
  ]);
  setBlocks(store.get(docName.page(child)), [paragraph(["Child body"])]);
  setBlocks(store.get(docName.page(grandchild)), [paragraph(["Grandchild body"])]);
  setBlocks(store.get(docName.page(rowA)), [{ type: "heading", props: { level: 2 }, content: "Row notes" }]);

  const db = store.get(docName.database(database));
  initDatabase(db, { template: "kanban" });
  const properties = readProperties(db);
  const status = properties.find((p) => p.name === "Status")!;
  const tags = properties.find((p) => p.name === "Tags")!;
  const due = properties.find((p) => p.name === "Due")!;
  const board = readViews(db).find((v) => v.type === "board")!;
  updateView(db, board.id, {
    hiddenProperties: [tags.id],
    filters: [{ id: "f1", propertyId: status.id, op: "isAnyOf", value: [status.options![1]!.id] }],
    sorts: [{ propertyId: due.id, direction: "desc" }],
  });
  setDueProperty(db, due.id);
  moveRow(db, rowB, { values: { [status.id]: status.options![2]!.id, [due.id]: "2026-12-24" } });
  moveRow(db, rowA, { beforeId: rowB, values: { [status.id]: status.options![0]!.id } }, { by: "7", at: 1 });

  const source: ExportSource = {
    pages: readPages(workspace),
    openDoc: store.openDoc,
    personName: (id) => (id === "42" ? "octo" : id),
  };
  return { store, workspace, source, ids: { root, child, folder, grandchild, database, rowA, rowB } };
}

function childrenOf(pages: PageMeta[], parentId: string | null): PageMeta[] {
  return pages.filter((p) => p.parentId === parentId).sort((a, b) => (a.rank < b.rank ? -1 : 1));
}

async function importInto(data: Uint8Array, name: string, times = 1) {
  const store = docStore();
  const workspace = store.get("workspace");
  createPage(workspace, { title: "Existing", parentId: null, kind: "page", createdBy: "me" });
  const files = Array.from({ length: times }, () => ({ name, data }));
  const roots = await runImport(planImport(files), { workspace, parentId: null, createdBy: "me", openDoc: store.openDoc });
  return { store, workspace, roots, pages: readPages(workspace) };
}

describe("export → import round trip", () => {
  test("a zip with its manifest restores the tree, content and database", async () => {
    const { source, store: from, ids } = buildSource();
    const file = await buildExport(source, ids.root, { format: "markdown", includeSubpages: true });
    expect(file.fileName).toBe("Şirket planı.zip");

    const { store, roots, pages } = await importInto(file.data, file.fileName);
    expect(roots).toHaveLength(1);
    const rootId = roots[0]!;
    const root = pages.find((p) => p.id === rootId)!;
    expect(root).toMatchObject({ title: "Şirket / planı", icon: "📘", parentId: null, kind: "page", createdBy: "me" });
    expect(childrenOf(pages, null).map((p) => p.title)).toEqual(["Existing", "Şirket / planı"]);

    const kids = childrenOf(pages, rootId);
    expect(kids.map((p) => p.title)).toEqual(["Child", "Folder", "Tasks"]);
    const [child, folder, database] = kids as [PageMeta, PageMeta, PageMeta];
    expect(folder).toMatchObject({ folder: true, iconName: "folder", color: "blue" });
    expect(database.kind).toBe("database");
    expect(childrenOf(pages, folder.id).map((p) => p.title)).toEqual(["Child"]);
    expect(Object.values(ids)).not.toContain(rootId);

    // Content: identical except that the mentions changed as the import requires.
    const imported = blocksOf(store.get(docName.page(rootId)));
    const original = blocksOf(from.get(docName.page(ids.root)));
    const mentionParagraph = (blocks: HeadlessBlock[]) => blocks[blocks.length - 2]!;
    expect(withoutIds(imported.slice(0, -2))).toEqual(withoutIds(original.slice(0, -2)));
    expect(withoutIds(imported[imported.length - 1])).toEqual(withoutIds(original[original.length - 1]));
    const content = mentionParagraph(imported).content as { type: string; props?: Record<string, unknown>; styles?: unknown }[];
    expect(content[1]!.props).toMatchObject({ kind: "page", id: child.id });
    expect(content[2]!.styles).toEqual({ textColor: "red" });
    expect(content[3]!.props).toEqual({ kind: "person", id: "42", mentionId: "", by: "", at: 0 });
    expect(blocksOf(store.get(docName.page(child.id)))[0]!.content).toEqual([{ type: "text", text: "Child body", styles: {} }]);

    // Database: same schema and views, rows in order with their values and content.
    const sourceDb = from.get(docName.database(ids.database));
    const db = store.get(docName.database(database.id));
    expect(readProperties(db)).toEqual(readProperties(sourceDb));
    expect(readViews(db)).toEqual(readViews(sourceDb));
    expect(readDatabaseSettings(db)).toEqual(readDatabaseSettings(sourceDb));
    const rows = childrenOf(pages, database.id);
    const rowData = readRows(db);
    const ordered = [...rows].sort((a, b) => (rowData.get(a.id)!.rank < rowData.get(b.id)!.rank ? -1 : 1));
    expect(ordered.map((p) => p.title)).toEqual(["Write, \"quoted\" spec", "Ship"]);
    const sourceRows = readRows(sourceDb);
    expect(rowData.get(ordered[0]!.id)!.values).toEqual(sourceRows.get(ids.rowA)!.values);
    expect(rowData.get(ordered[1]!.id)!.values).toEqual(sourceRows.get(ids.rowB)!.values);
    expect(blocksOf(store.get(docName.page(ordered[0]!.id)))[0]).toMatchObject({ type: "heading", content: [{ text: "Row notes" }] });
    expect(assignedRows(db, "42")).toEqual([]);
    expect(db.getMap<Y.Map<unknown>>("rows").get(ordered[0]!.id)!.has("assignedBy")).toBe(false);
  });

  test("the zip holds readable Markdown and CSV files laid out like Notion's export", async () => {
    const { source, ids } = buildSource();
    const file = await buildExport(source, ids.root, { format: "markdown", includeSubpages: true });
    const files = unzipSync(file.data);
    expect(Object.keys(files).sort()).toEqual([
      "revia.json",
      "Şirket planı.md",
      "Şirket planı/Child.md",
      "Şirket planı/Folder/Child.md",
      "Şirket planı/Tasks.csv",
      "Şirket planı/Tasks.md",
      "Şirket planı/Tasks/Ship.md",
      "Şirket planı/Tasks/Write, quoted spec.md",
    ]);
    const root = strFromU8(files["Şirket planı.md"]!);
    expect(root.startsWith("# 📘 Şirket / planı\n")).toBe(true);
    expect(root).toContain("[Child](%C5%9Eirket%20plan%C4%B1/Child.md)");
    expect(root).toContain("@octo");
    const csv = strFromU8(files["Şirket planı/Tasks.csv"]!);
    // A byte order mark, so Excel reads the file as UTF-8 (TextDecoder drops it when decoding).
    expect([...files["Şirket planı/Tasks.csv"]!.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(csv.startsWith("Title,Status,Priority,Tags,Due\r\n")).toBe(true);
    expect(csv).toContain('"Write, ""quoted"" spec",To do,,,\r\n');
    expect(csv).toContain("Ship,Done,,,2026-12-24\r\n");
    expect(strFromU8(files["Şirket planı/Tasks.md"]!)).toContain("[Ship](Tasks/Ship.md)");
  });

  test("without the manifest, the Markdown files rebuild the tree and page links", async () => {
    const { source, ids } = buildSource();
    const file = await buildExport(source, ids.root, { format: "markdown", includeSubpages: true });
    const files = unzipSync(file.data);
    delete files["revia.json"];
    const { store, roots, pages } = await importInto(zipSync(files), "export.zip");

    expect(roots).toHaveLength(1);
    const root = pages.find((p) => p.id === roots[0])!;
    expect(root.title).toBe("📘 Şirket / planı");
    const kids = childrenOf(pages, root.id);
    expect(kids.map((p) => p.title).sort()).toEqual(["Child", "Folder", "Tasks"]);
    const folder = kids.find((p) => p.title === "Folder")!;
    expect(folder.folder).toBe(true);
    expect(childrenOf(pages, folder.id).map((p) => p.title)).toEqual(["Child"]);
    // The database comes back as a page holding its table, with the rows below it.
    const tasks = kids.find((p) => p.title === "Tasks")!;
    expect(tasks.kind).toBe("page");
    expect(childrenOf(pages, tasks.id).map((p) => p.title).sort()).toEqual(["Ship", "Write, \"quoted\" spec"]);

    const child = kids.find((p) => p.title === "Child")!;
    const json = JSON.stringify(blocksOf(store.get(docName.page(root.id))));
    expect(json).toContain(`"id":"${child.id}"`);
    expect(json).toContain("Şirket planı");
    expect(blocksOf(store.get(docName.page(child.id)))[0]!.content).toEqual([{ type: "text", text: "Child body", styles: {} }]);
  });

  test("a page without subpages exports as one Markdown file that imports again", async () => {
    const { source, ids } = buildSource();
    const file = await buildExport(source, ids.child, { format: "markdown", includeSubpages: false });
    expect(file.fileName).toBe("Child.md");
    expect(strFromU8(file.data)).toBe("# Child\n\nChild body\n");
    const { store, roots, pages } = await importInto(file.data, file.fileName);
    expect(pages.find((p) => p.id === roots[0])!.title).toBe("Child");
    expect(blocksOf(store.get(docName.page(roots[0]!)))[0]!.content).toEqual([{ type: "text", text: "Child body", styles: {} }]);
  });

  test("HTML export escapes titles and builds a zip of linked pages", async () => {
    const { source, workspace, ids } = buildSource();
    updatePage(workspace, ids.child, { title: "<script>alert(1)</script>" });
    source.pages = readPages(workspace);
    const single = await buildExport(source, ids.child, { format: "html", includeSubpages: false });
    const html = strFromU8(single.data);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");

    const zip = unzipSync((await buildExport(source, ids.root, { format: "html", includeSubpages: true })).data);
    expect(Object.keys(zip)).toContain("Şirket planı/Tasks.html");
    expect(strFromU8(zip["Şirket planı/Tasks.html"]!)).toContain('href="Tasks/Ship.html"');
  });

  test("PDF export is one printable document with every page and in-document links", async () => {
    const { source, ids } = buildSource();
    const file = await buildExport(source, ids.root, { format: "pdf", includeSubpages: true });
    const html = strFromU8(file.data);
    expect(html).toContain(`id="page-${ids.grandchild}"`);
    expect(html).toContain(`href="#page-${ids.child}"`);
    expect(html.match(/class="page-break"/g)).toHaveLength(5);
  });

  test("unusable files are refused", () => {
    expect(() => planImport([{ name: "photo.png", data: new Uint8Array(1) }])).toThrow(ImportError);
    expect(() => planImport([{ name: "broken.zip", data: strToU8("not a zip") }])).toThrow(ImportError);
    expect(() => planImport([{ name: "empty.zip", data: zipSync({ "a.txt": strToU8("x") }) }])).toThrow(ImportError);
  });

  test("the same zip picked twice makes two independent copies", async () => {
    const { source, ids } = buildSource();
    const file = await buildExport(source, ids.root, { format: "markdown", includeSubpages: true });
    const { store, roots, pages } = await importInto(file.data, file.fileName, 2);
    expect(roots).toHaveLength(2);
    expect(new Set(roots).size).toBe(2);
    for (const root of roots) {
      const database = childrenOf(pages, root).find((p) => p.kind === "database")!;
      const rowPages = childrenOf(pages, database.id).map((p) => p.id).sort();
      const entries = [...readRows(store.get(docName.database(database.id))).keys()].sort();
      expect(entries).toEqual(rowPages);
      expect(entries).toHaveLength(2);
    }
  });

  test("imported blocks keep only safe link and media URLs", () => {
    const blocks = prepareBlocks(
      [
        {
          type: "paragraph",
          content: [
            { type: "link", href: "javascript:alert(1)", content: [{ type: "text", text: "bad", styles: {} }] },
            { type: "link", href: "https://example.com", content: [{ type: "text", text: "good", styles: {} }] },
          ],
          children: [],
        },
        { type: "image", props: { url: "java\nscript:alert(1)", name: "x" }, children: [] },
        { type: "image", props: { url: "https://example.com/a.png" }, children: [] },
      ],
      new Map(),
    ) as unknown as { content?: unknown[]; props?: { url: string } }[];
    expect(blocks[0]!.content).toEqual([
      { type: "text", text: "bad", styles: {} },
      { type: "link", href: "https://example.com", content: [{ type: "text", text: "good", styles: {} }] },
    ]);
    expect(blocks[1]!.props!.url).toBe("");
    expect(blocks[2]!.props!.url).toBe("https://example.com/a.png");
  });

  test("zip paths that escape the root are ignored", async () => {
    const data = zipSync({ "../evil.md": strToU8("# Evil\n"), "ok.md": strToU8("# Fine\n") });
    const { pages, roots } = await importInto(data, "x.zip");
    expect(roots.map((id) => pages.find((p) => p.id === id)!.title)).toEqual(["Fine"]);
  });
});
