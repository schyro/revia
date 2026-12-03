import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  addProperty,
  assignedRows,
  initDatabase,
  moveRow,
  readDatabaseSettings,
  readProperties,
  readRows,
  readViews,
  setDueProperty,
  updateView,
} from "./database";
import { compareRank } from "./order";
import type { PropertyDefinition } from "./schema";
import {
  createImportedPages,
  encodePath,
  ExportManifest,
  formatCellValue,
  parseCsv,
  readDatabaseSchemaJson,
  relativePath,
  safeFileName,
  toCsv,
  uniqueFileName,
  writeImportedDatabase,
  type ImportPage,
  type ManifestDatabase,
  type ManifestPage,
} from "./transfer";
import { childrenOf, createPage, readPages } from "./workspace";

describe("safeFileName", () => {
  it("replaces Windows-illegal characters and control characters with spaces", () => {
    expect(safeFileName('a<b>c:d"e/f\\g|h?i*j')).toBe("a b c d e f g h i j");
    expect(safeFileName("a\u0000b\u001fc\u007fd\ne")).toBe("a b c d e");
  });

  it("collapses whitespace and trims", () => {
    expect(safeFileName("  a \t  b\n\nc  ")).toBe("a b c");
  });

  it("strips trailing dots and spaces", () => {
    expect(safeFileName("report...")).toBe("report");
    expect(safeFileName("report . . ")).toBe("report");
  });

  it("falls back to Untitled when nothing is left", () => {
    expect(safeFileName("")).toBe("Untitled");
    expect(safeFileName("   ")).toBe("Untitled");
    expect(safeFileName("...")).toBe("Untitled");
    expect(safeFileName('<>:"/\\|?*')).toBe("Untitled");
  });

  it("suffixes reserved device names, case-insensitively and with extensions", () => {
    expect(safeFileName("CON")).toBe("CON_");
    expect(safeFileName("nul")).toBe("nul_");
    expect(safeFileName("com1")).toBe("com1_");
    expect(safeFileName("LPT9")).toBe("LPT9_");
    expect(safeFileName("con.txt")).toBe("con.txt_");
    expect(safeFileName("prn")).toBe("prn_");
    expect(safeFileName("aux")).toBe("aux_");
  });

  it("leaves names that only start with a reserved word alone", () => {
    expect(safeFileName("console")).toBe("console");
    expect(safeFileName("com10")).toBe("com10");
    expect(safeFileName("nullable")).toBe("nullable");
  });

  it("cuts to maxLength", () => {
    expect(safeFileName("abcdefghij", 5)).toBe("abcde");
    expect(safeFileName("x".repeat(200)).length).toBe(80);
  });

  it("does not leave half of a surrogate pair at the cut", () => {
    const cut = safeFileName("ab\u{1F600}cd", 3);
    expect(cut).toBe("ab");
    // A pair that fits whole is kept.
    expect(safeFileName("ab\u{1F600}cd", 4)).toBe("ab\u{1F600}");
    for (let max = 1; max < 8; max += 1) {
      const name = safeFileName("a\u{1F600}b\u{1F680}c", max);
      expect(name).not.toMatch(/[\ud800-\udbff]$/);
    }
  });

  it("trims whitespace exposed by the cut", () => {
    expect(safeFileName("ab cd", 3)).toBe("ab");
  });

  it("keeps Turkish characters", () => {
    expect(safeFileName("Çağrı İşleri ğüşöı")).toBe("Çağrı İşleri ğüşöı");
  });
});

describe("uniqueFileName", () => {
  it("returns the name unchanged when free and records it", () => {
    const taken = new Set<string>();
    expect(uniqueFileName(taken, "Page", ".md")).toBe("Page.md");
    expect(taken.has("page.md")).toBe(true);
  });

  it("appends (2), (3) for repeats", () => {
    const taken = new Set<string>();
    expect(uniqueFileName(taken, "Page", ".md")).toBe("Page.md");
    expect(uniqueFileName(taken, "Page", ".md")).toBe("Page (2).md");
    expect(uniqueFileName(taken, "Page", ".md")).toBe("Page (3).md");
  });

  it("compares case-insensitively", () => {
    const taken = new Set<string>();
    expect(uniqueFileName(taken, "Page", ".md")).toBe("Page.md");
    expect(uniqueFileName(taken, "PAGE", ".md")).toBe("PAGE (2).md");
    expect(uniqueFileName(taken, "page", ".md")).toBe("page (3).md");
  });

  it("handles empty extensions and different extensions", () => {
    const taken = new Set<string>();
    expect(uniqueFileName(taken, "Folder", "")).toBe("Folder");
    expect(uniqueFileName(taken, "Folder", "")).toBe("Folder (2)");
    expect(uniqueFileName(taken, "Folder", ".md")).toBe("Folder.md");
    expect(uniqueFileName(taken, "Folder", ".md")).toBe("Folder (2).md");
  });

  it("skips suffixes that are taken already", () => {
    const taken = new Set<string>(["a.md", "a (2).md"]);
    expect(uniqueFileName(taken, "a", ".md")).toBe("a (3).md");
  });
});

describe("encodePath", () => {
  it("encodes each segment but keeps separators", () => {
    expect(encodePath("a b/c#d/ç.md")).toBe("a%20b/c%23d/%C3%A7.md");
  });

  it("keeps . and .. segments", () => {
    expect(encodePath("../../x y/./z.md")).toBe("../../x%20y/./z.md");
  });

  it("encodes characters such as ? % and parentheses sensibly", () => {
    expect(encodePath("a?b/100%.md")).toBe("a%3Fb/100%25.md");
  });
});

describe("relativePath", () => {
  it("handles the same folder", () => {
    expect(relativePath("a/b/x.md", "a/b/y.md")).toBe("y.md");
    expect(relativePath("x.md", "y.md")).toBe("y.md");
  });

  it("handles a child folder", () => {
    expect(relativePath("a/x.md", "a/b/y.md")).toBe("b/y.md");
    expect(relativePath("x.md", "a/b/y.md")).toBe("a/b/y.md");
  });

  it("handles parent folders", () => {
    expect(relativePath("a/b/x.md", "a/y.md")).toBe("../y.md");
    expect(relativePath("a/b/c/x.md", "a/y.md")).toBe("../../y.md");
    expect(relativePath("a/b/x.md", "y.md")).toBe("../../y.md");
  });

  it("handles sibling subtrees", () => {
    expect(relativePath("a/b/x.md", "a/c/y.md")).toBe("../c/y.md");
    expect(relativePath("a/b/x.md", "c/d/y.md")).toBe("../../c/d/y.md");
  });

  it("does not treat a file named like a folder as that folder", () => {
    expect(relativePath("a/x.md", "a/b")).toBe("b");
    expect(relativePath("a/b/x.md", "a/b")).toBe("../b");
  });
});

describe("toCsv", () => {
  it("joins fields with commas and rows with CRLF, ending with CRLF", () => {
    expect(toCsv([["a", "b"], ["c", "d"]])).toBe("a,b\r\nc,d\r\n");
  });

  it("quotes fields with commas, quotes, CR or LF", () => {
    expect(toCsv([["a,b", 'say "hi"', "l1\nl2", "c\rd", "plain"]])).toBe('"a,b","say ""hi""","l1\nl2","c\rd",plain\r\n');
  });

  it("leaves empty fields empty", () => {
    expect(toCsv([["", "x", ""]])).toBe(",x,\r\n");
  });
});

describe("parseCsv", () => {
  it("parses CRLF and LF line ends", () => {
    expect(parseCsv("a,b\r\nc,d\r\n")).toEqual([["a", "b"], ["c", "d"]]);
    expect(parseCsv("a,b\nc,d\n")).toEqual([["a", "b"], ["c", "d"]]);
  });

  it("handles a missing trailing newline and a trailing newline alike", () => {
    expect(parseCsv("a,b\nc,d")).toEqual([["a", "b"], ["c", "d"]]);
    expect(parseCsv("a,b\nc,d\n")).toEqual([["a", "b"], ["c", "d"]]);
  });

  it("returns no rows for empty text", () => {
    expect(parseCsv("")).toEqual([]);
  });

  it("keeps empty fields", () => {
    expect(parseCsv("a,,c\n,,\n")).toEqual([["a", "", "c"], ["", "", ""]]);
    expect(parseCsv('"",x\n')).toEqual([["", "x"]]);
  });

  it("parses quoted fields with commas, doubled quotes and line breaks", () => {
    expect(parseCsv('"a,b","say ""hi""","l1\r\nl2","l3\nl4"\r\n')).toEqual([["a,b", 'say "hi"', "l1\r\nl2", "l3\nl4"]]);
  });

  it("ignores a leading byte order mark", () => {
    expect(parseCsv("﻿Name,Value\r\nx,1\r\n")).toEqual([["Name", "Value"], ["x", "1"]]);
  });

  it("keeps a quote in the middle of an unquoted field literally", () => {
    expect(parseCsv('5" pipe,b\n')).toEqual([['5" pipe', "b"]]);
  });

  it("round-trips tricky values", () => {
    const rows = [
      ["Başlık", "Açıklama", "Not"],
      ["İstanbul, Türkiye", 'ŞÇĞÜÖİı "tırnak"', "satır 1\r\nsatır 2"],
      ["emoji \u{1F600}\u{1F680}", "a\nb", ""],
      ["", "", ""],
      ['"', '""', ","],
      [" lead", "trail ", "\r"],
    ];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it("round-trips a row with a single empty field", () => {
    expect(parseCsv(toCsv([[""], ["x"]]))).toEqual([[""], ["x"]]);
  });
});

describe("formatCellValue", () => {
  const options = [
    { id: "o1", name: "One", color: "gray", rank: "a" },
    { id: "o2", name: "Two", color: "blue", rank: "b" },
  ];
  const prop = (type: PropertyDefinition["type"], withOptions = false): PropertyDefinition => ({
    id: "p",
    name: "P",
    type,
    rank: "a",
    ...(withOptions ? { options } : {}),
  });
  const names = (id: string) => ({ "1": "Ada", "2": "Linus" })[id] ?? `user-${id}`;
  const format = (type: PropertyDefinition["type"], raw: unknown, withOptions = false) =>
    formatCellValue(prop(type, withOptions), raw, names);

  it("formats text and url as they are", () => {
    expect(format("text", "hello, İstanbul")).toBe("hello, İstanbul");
    expect(format("url", "https://example.com")).toBe("https://example.com");
    expect(format("text", "")).toBe("");
    expect(format("text", 5)).toBe("");
    expect(format("url", null)).toBe("");
  });

  it("formats numbers", () => {
    expect(format("number", 42)).toBe("42");
    expect(format("number", 0)).toBe("0");
    expect(format("number", -1.5)).toBe("-1.5");
    expect(format("number", "42")).toBe("");
    expect(format("number", Number.NaN)).toBe("");
    expect(format("number", Infinity)).toBe("");
  });

  it("formats select and status by option name", () => {
    expect(format("select", "o2", true)).toBe("Two");
    expect(format("status", "o1", true)).toBe("One");
    expect(format("select", "missing", true)).toBe("");
    expect(format("status", 3, true)).toBe("");
    expect(format("select", "o1")).toBe("");
  });

  it("formats multiSelect as a comma separated list of names, dropping unknown ids", () => {
    expect(format("multiSelect", ["o1", "o2"], true)).toBe("One, Two");
    expect(format("multiSelect", ["o2", "gone", "o1"], true)).toBe("Two, One");
    expect(format("multiSelect", ["gone"], true)).toBe("");
    expect(format("multiSelect", [], true)).toBe("");
    expect(format("multiSelect", "o1", true)).toBe("");
  });

  it("formats person values with the name lookup", () => {
    expect(format("person", ["1", "2"])).toBe("Ada, Linus");
    expect(format("person", ["9"])).toBe("user-9");
    expect(format("person", ["1", 2, null])).toBe("Ada");
    expect(format("person", [])).toBe("");
    expect(format("person", "1")).toBe("");
  });

  it("formats checkboxes as Yes and No", () => {
    expect(format("checkbox", true)).toBe("Yes");
    expect(format("checkbox", false)).toBe("No");
    expect(format("checkbox", "true")).toBe("");
    expect(format("checkbox", undefined)).toBe("");
  });

  it("formats dates as ISO dates and rejects other strings", () => {
    expect(format("date", "2024-03-09")).toBe("2024-03-09");
    expect(format("date", "09/03/2024")).toBe("");
    expect(format("date", "2024-03-09T10:00:00Z")).toBe("");
    expect(format("date", 20240309)).toBe("");
  });
});

describe("ExportManifest", () => {
  const databasePage = {
    id: "db",
    title: "Tasks",
    kind: "database",
    file: "Tasks.csv",
    children: [],
    database: {
      properties: [{ id: "p1", name: "Status", type: "status", rank: "a", options: [] }],
      views: [{ id: "v1", name: "Board", type: "board", rank: "a" }],
      settings: { dueProperty: null },
      rows: [
        {
          page: { id: "r1", title: "Row", kind: "page", blocks: [{ type: "paragraph" }], children: [] },
          values: { p1: "o1" },
        },
      ],
    },
  };
  const valid = {
    format: "revia-export",
    version: 1,
    exportedAt: 1700000000000,
    futureField: "kept",
    pages: [
      {
        id: "a",
        title: "Root",
        icon: "\u{1F600}",
        iconName: "star",
        color: "blue",
        kind: "page",
        folder: true,
        file: "Root.md",
        blocks: [{ type: "paragraph", content: "x" }],
        children: [{ id: "b", title: "Child", kind: "page", children: [{ id: "c", title: "Grand", kind: "page", children: [] }] }, databasePage],
      },
    ],
  };

  it("parses a valid nested manifest", () => {
    const result = ExportManifest.safeParse(valid);
    expect(result.success).toBe(true);
    if (!result.success) return;
    const root = result.data.pages[0]!;
    expect(root).toMatchObject({ id: "a", title: "Root", icon: "\u{1F600}", iconName: "star", color: "blue", folder: true, file: "Root.md" });
    expect(root.blocks).toEqual([{ type: "paragraph", content: "x" }]);
    expect(root.children.map((c) => c.id)).toEqual(["b", "db"]);
    expect(root.children[0]!.children[0]!.id).toBe("c");
    const db = root.children[1]!.database!;
    expect(db.properties).toHaveLength(1);
    expect(db.views[0]).toMatchObject({ id: "v1", name: "Board" });
    expect(db.settings).toEqual({ dueProperty: null });
    expect(db.rows[0]!.page.blocks).toEqual([{ type: "paragraph" }]);
    expect(db.rows[0]!.values).toEqual({ p1: "o1" });
    expect((result.data as Record<string, unknown>).futureField).toBe("kept");
  });

  it("defaults children to [] when missing or not an array", () => {
    const manifest = { ...valid, pages: [{ id: "a", title: "T", kind: "page", children: "nope" }, { id: "b", title: "T", kind: "page" }] };
    const result = ExportManifest.safeParse(manifest);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.pages.map((p) => p.children)).toEqual([[], []]);
  });

  it("turns invalid optional fields into undefined and a bad title into an empty one", () => {
    const manifest = {
      ...valid,
      pages: [{ id: "a", title: 5, icon: 1, iconName: {}, color: [], folder: "yes", file: 3, blocks: "bad", kind: "page", children: [] }],
    };
    const result = ExportManifest.safeParse(manifest);
    expect(result.success).toBe(true);
    if (!result.success) return;
    const page = result.data.pages[0]!;
    expect(page.title).toBe("");
    expect(page.icon).toBeUndefined();
    expect(page.iconName).toBeUndefined();
    expect(page.color).toBeUndefined();
    expect(page.folder).toBeUndefined();
    expect(page.file).toBeUndefined();
    expect(page.blocks).toBeUndefined();
  });

  it("repairs a malformed database", () => {
    const manifest = {
      ...valid,
      pages: [
        { id: "a", title: "DB", kind: "database", children: [], database: { properties: "x", views: 3, settings: [], rows: "none" } },
        { id: "b", title: "DB2", kind: "database", children: [], database: "broken" },
      ],
    };
    const result = ExportManifest.safeParse(manifest);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.pages[0]!.database).toEqual({ properties: [], views: [], settings: {}, rows: [] });
    expect(result.data.pages[1]!.database).toBeUndefined();
  });

  it("fails for a wrong format or version", () => {
    expect(ExportManifest.safeParse({ ...valid, format: "other" }).success).toBe(false);
    expect(ExportManifest.safeParse({ ...valid, version: 2 }).success).toBe(false);
    expect(ExportManifest.safeParse({ ...valid, version: undefined }).success).toBe(false);
  });

  it("fails for a bad page kind, missing id, or pages that are not an array", () => {
    expect(ExportManifest.safeParse({ ...valid, pages: [{ id: "a", title: "T", kind: "folder", children: [] }] }).success).toBe(false);
    expect(ExportManifest.safeParse({ ...valid, pages: [{ title: "T", kind: "page", children: [] }] }).success).toBe(false);
    expect(ExportManifest.safeParse({ ...valid, pages: "x" }).success).toBe(false);
    expect(ExportManifest.safeParse({ ...valid, exportedAt: "now" }).success).toBe(false);
  });
});

describe("import", () => {
  const writer = { by: "writer-1", at: 1234 };
  const ROWS = ["row-1", "row-2", "row-3"];

  function sourceDatabase() {
    const doc = new Y.Doc();
    initDatabase(doc, { template: "kanban" });
    const person = addProperty(doc, { name: "Owner", type: "person" });
    const checkbox = addProperty(doc, { name: "Done?", type: "checkbox" });
    const number = addProperty(doc, { name: "Cost", type: "number" });
    const text = addProperty(doc, { name: "Notes", type: "text" });
    const props = readProperties(doc);
    const byName = (name: string) => props.find((p) => p.name === name)!;
    const status = byName("Status");
    const priority = byName("Priority");
    const tags = byName("Tags");
    const due = byName("Due");
    const optionId = (property: PropertyDefinition, name: string) => property.options!.find((o) => o.name === name)!.id;
    // Tags has no options by default; add two through the raw property entry.
    const board = readViews(doc).find((v) => v.name === "Board")!;
    updateView(doc, board.id, {
      filters: [{ id: "f1", propertyId: status.id, op: "is", value: optionId(status, "To do") }],
      sorts: [{ propertyId: number, direction: "desc" }],
      hiddenProperties: [text],
    });
    setDueProperty(doc, due.id);
    moveRow(doc, ROWS[0]!, {
      values: {
        [status.id]: optionId(status, "To do"),
        [priority.id]: optionId(priority, "High"),
        [person]: ["42", "43"],
        [checkbox]: true,
        [number]: 12.5,
        [text]: "First, \"quoted\"\nnote",
        [due.id]: "2024-05-06",
      },
    }, writer);
    moveRow(doc, ROWS[1]!, { values: { [status.id]: optionId(status, "Done"), [number]: 0 } });
    moveRow(doc, ROWS[2]!, { values: { [text]: "third" } });
    return { doc, status, priority, tags, due, person, checkbox, number, text, optionId };
  }

  function manifestDatabase(src: Y.Doc, order = ROWS, patch: (values: Record<string, unknown>, id: string) => Record<string, unknown> = (v) => v): ManifestDatabase {
    const rows = readRows(src);
    return {
      ...readDatabaseSchemaJson(src),
      rows: order.map((id) => ({
        page: { id, title: `Title ${id}`, kind: "page" as const, children: [] },
        values: patch({ ...rows.get(id)!.values }, id),
      })),
    };
  }

  const importPage = (key: string, extra: Partial<ImportPage> = {}): ImportPage => ({ key, title: key, kind: "page", children: [], ...extra });

  describe("readDatabaseSchemaJson", () => {
    it("returns raw entries with ids, plus the settings", () => {
      const { doc, status, due } = sourceDatabase();
      const schema = readDatabaseSchemaJson(doc);
      expect(schema.properties.map((p) => p.id).sort()).toEqual(readProperties(doc).map((p) => p.id).sort());
      expect(schema.properties.find((p) => p.id === status.id)).toMatchObject({ name: "Status", type: "status" });
      expect(schema.views.map((v) => v.name).sort()).toEqual(["Board", "Table"]);
      expect(schema.settings).toEqual({ dueProperty: due.id });
    });

    it("is empty for a doc without database data", () => {
      expect(readDatabaseSchemaJson(new Y.Doc())).toEqual({ properties: [], views: [], settings: {} });
    });
  });

  describe("createImportedPages", () => {
    it("ranks roots after the existing siblings of the parent, keeps order and builds children", () => {
      const doc = new Y.Doc();
      const parent = createPage(doc, { title: "Parent", parentId: null, kind: "page", createdBy: "x" });
      const first = createPage(doc, { title: "First", parentId: parent, kind: "page", createdBy: "x" });
      const second = createPage(doc, { title: "Second", parentId: parent, kind: "page", createdBy: "x" });
      const { entries, ids } = createImportedPages(
        doc,
        [
          importPage("A", { children: [importPage("A1", { children: [importPage("A1a")] }), importPage("A2")] }),
          importPage("B"),
        ],
        { parentId: parent, createdBy: "importer" },
      );
      const pages = readPages(doc);
      expect(childrenOf(pages, parent).map((p) => p.title)).toEqual(["First", "Second", "A", "B"]);
      const a = pages.find((p) => p.id === ids.get("A"))!;
      const b = pages.find((p) => p.id === ids.get("B"))!;
      const lastExisting = pages.find((p) => p.id === second)!;
      expect(compareRank(lastExisting.rank, a.rank)).toBe(-1);
      expect(compareRank(a.rank, b.rank)).toBe(-1);
      expect(childrenOf(pages, ids.get("A")!).map((p) => p.title)).toEqual(["A1", "A2"]);
      expect(childrenOf(pages, ids.get("A1")!).map((p) => p.title)).toEqual(["A1a"]);
      expect(pages.find((p) => p.id === first)!.title).toBe("First");
      // Parents come before their children, and the first root first.
      expect(entries.map((e) => e.key)).toEqual(["A", "A1", "A1a", "A2", "B"]);
      for (const e of entries) expect(ids.get(e.key)).toBe(e.id);
      for (const p of pages.filter((p) => ids.get("A") && [...ids.values()].includes(p.id))) {
        expect(p.createdBy).toBe("importer");
        expect(p.archived).toBe(false);
      }
    });

    it("places roots after the last root of an existing workspace and at the top level", () => {
      const doc = new Y.Doc();
      createPage(doc, { title: "One", parentId: null, kind: "page", createdBy: "x" });
      createPage(doc, { title: "Two", parentId: null, kind: "page", createdBy: "x" });
      createImportedPages(doc, [importPage("C"), importPage("D")], { parentId: null, createdBy: "me" });
      expect(childrenOf(readPages(doc), null).map((p) => p.title)).toEqual(["One", "Two", "C", "D"]);
    });

    it("counts archived siblings when ranking", () => {
      const doc = new Y.Doc();
      const old = createPage(doc, { title: "Old", parentId: null, kind: "page", createdBy: "x" });
      doc.getMap<Y.Map<unknown>>("pages").get(old)!.set("archived", true);
      const { ids } = createImportedPages(doc, [importPage("N")], { parentId: null, createdBy: "me" });
      const pages = readPages(doc);
      expect(compareRank(pages.find((p) => p.id === old)!.rank, pages.find((p) => p.id === ids.get("N"))!.rank)).toBe(-1);
    });

    it("copies icon, iconName and color, sets folder only on kind page, and sets createdBy", () => {
      const doc = new Y.Doc();
      const { entries, ids } = createImportedPages(
        doc,
        [
          importPage("styled", { icon: "\u{1F600}", iconName: "star", color: "red", folder: true }),
          importPage("plain"),
          importPage("db", { kind: "database", folder: true }),
          importPage("notfolder", { folder: false }),
        ],
        { parentId: null, createdBy: "importer" },
      );
      const pages = readPages(doc);
      const get = (key: string) => pages.find((p) => p.id === ids.get(key))!;
      expect(get("styled")).toMatchObject({ title: "styled", icon: "\u{1F600}", iconName: "star", color: "red", folder: true, kind: "page", createdBy: "importer", parentId: null });
      expect(get("plain").icon).toBeUndefined();
      expect(get("plain").iconName).toBeUndefined();
      expect(get("plain").color).toBeUndefined();
      expect(get("plain").folder).toBeUndefined();
      expect(get("db").kind).toBe("database");
      expect(get("db").folder).toBeUndefined();
      expect(get("notfolder").folder).toBeUndefined();
      expect(entries.find((e) => e.key === "styled")).toMatchObject({ kind: "page", folder: true });
      expect(entries.find((e) => e.key === "db")).toMatchObject({ kind: "database", folder: false });
      expect(entries.find((e) => e.key === "plain")).toMatchObject({ folder: false });
    });

    it("keeps the first id for a repeated key but still creates both entries", () => {
      const doc = new Y.Doc();
      const { entries, ids } = createImportedPages(doc, [importPage("dup"), importPage("dup")], { parentId: null, createdBy: "me" });
      expect(entries).toHaveLength(2);
      expect(ids.get("dup")).toBe(entries[0]!.id);
      expect(readPages(doc)).toHaveLength(2);
    });

    it("does nothing for no roots", () => {
      const doc = new Y.Doc();
      const result = createImportedPages(doc, [], { parentId: null, createdBy: "me" });
      expect(result.entries).toEqual([]);
      expect(result.ids.size).toBe(0);
      expect(readPages(doc)).toEqual([]);
    });
  });

  describe("writeImportedDatabase", () => {
    function rowIdMap(): Map<string, string> {
      return new Map(ROWS.map((id) => [id, `new-${id}`]));
    }

    it("round-trips properties, views and settings", () => {
      const { doc: src } = sourceDatabase();
      const dst = new Y.Doc();
      writeImportedDatabase(dst, manifestDatabase(src), rowIdMap());
      expect(readProperties(dst)).toEqual(readProperties(src));
      expect(readViews(dst)).toEqual(readViews(src));
      expect(readDatabaseSettings(dst)).toEqual(readDatabaseSettings(src));
      const board = readViews(dst).find((v) => v.name === "Board")!;
      expect(board.filters).toHaveLength(1);
      expect(board.sorts).toHaveLength(1);
      expect(readDatabaseSettings(dst).dueProperty).not.toBeNull();
    });

    it("keeps null settings", () => {
      const { doc: src } = sourceDatabase();
      setDueProperty(src, null);
      const dst = new Y.Doc();
      writeImportedDatabase(dst, manifestDatabase(src), rowIdMap());
      expect(readDatabaseSettings(dst)).toEqual({ dueProperty: null });
    });

    it("writes rows under the new ids, in manifest order, with equal values", () => {
      const { doc: src, person, checkbox, number, text, status, priority, due } = sourceDatabase();
      const dst = new Y.Doc();
      writeImportedDatabase(dst, manifestDatabase(src), rowIdMap());
      const rows = readRows(dst);
      expect([...rows.keys()].sort()).toEqual(ROWS.map((id) => `new-${id}`).sort());
      const ordered = [...rows.entries()].sort((a, b) => compareRank(a[1].rank, b[1].rank)).map(([id]) => id);
      expect(ordered).toEqual(["new-row-1", "new-row-2", "new-row-3"]);
      const source = readRows(src);
      for (const id of ROWS) expect(rows.get(`new-${id}`)!.values).toEqual(source.get(id)!.values);
      expect(rows.get("new-row-1")!.values).toMatchObject({
        [person]: ["42", "43"],
        [checkbox]: true,
        [number]: 12.5,
        [text]: 'First, "quoted"\nnote',
        [due.id]: "2024-05-06",
      });
      expect(rows.get("new-row-1")!.values[status.id]).toBe(source.get("row-1")!.values[status.id]);
      expect(rows.get("new-row-1")!.values[priority.id]).toBeDefined();
      expect(rows.get("new-row-2")!.values[number]).toBe(0);
    });

    it("follows the manifest order, not the source ranks", () => {
      const { doc: src } = sourceDatabase();
      const dst = new Y.Doc();
      writeImportedDatabase(dst, manifestDatabase(src, ["row-3", "row-1", "row-2"]), rowIdMap());
      const ordered = [...readRows(dst).entries()].sort((a, b) => compareRank(a[1].rank, b[1].rank)).map(([id]) => id);
      expect(ordered).toEqual(["new-row-3", "new-row-1", "new-row-2"]);
    });

    it("drops invalid values and values of unknown properties", () => {
      const { doc: src, status, priority, number, checkbox, due, person, text } = sourceDatabase();
      const dst = new Y.Doc();
      const database = manifestDatabase(src, ROWS, (values, id) =>
        id === "row-3"
          ? {
              [status.id]: "no-such-option",
              [priority.id]: 5,
              [number]: "12",
              [checkbox]: "yes",
              [due.id]: "06/05/2024",
              [person]: [],
              [text]: "kept",
              "unknown-property": "x",
            }
          : values,
      );
      writeImportedDatabase(dst, database, rowIdMap());
      const row = readRows(dst).get("new-row-3")!;
      expect(row.values).toEqual({ [text]: "kept" });
    });

    it("skips rows whose page id is missing from rowIds", () => {
      const { doc: src } = sourceDatabase();
      const dst = new Y.Doc();
      const ids = rowIdMap();
      ids.delete("row-2");
      writeImportedDatabase(dst, manifestDatabase(src), ids);
      const rows = readRows(dst);
      expect([...rows.keys()].sort()).toEqual(["new-row-1", "new-row-3"]);
      const ordered = [...rows.entries()].sort((a, b) => compareRank(a[1].rank, b[1].rank)).map(([id]) => id);
      expect(ordered).toEqual(["new-row-1", "new-row-3"]);
    });

    it("writes no assignedBy, so nobody is notified", () => {
      const { doc: src, person } = sourceDatabase();
      // The source has the assignment entry for the writer; the copy must not.
      expect(assignedRows(src, "42")).toHaveLength(1);
      const dst = new Y.Doc();
      writeImportedDatabase(dst, manifestDatabase(src), rowIdMap());
      expect(readRows(dst).get("new-row-1")!.values[person]).toEqual(["42", "43"]);
      expect(assignedRows(dst, "42")).toEqual([]);
      expect(assignedRows(dst, "43")).toEqual([]);
      dst.getMap<Y.Map<unknown>>("rows").forEach((row) => expect(row.get("assignedBy")).toBeUndefined());
    });

    it("leaves existing properties, views and rows alone", () => {
      const { doc: src } = sourceDatabase();
      const dst = new Y.Doc();
      const database = manifestDatabase(src);
      writeImportedDatabase(dst, database, rowIdMap());
      const before = JSON.stringify([readProperties(dst), readViews(dst), [...readRows(dst)]]);
      writeImportedDatabase(dst, database, rowIdMap());
      expect(JSON.stringify([readProperties(dst), readViews(dst), [...readRows(dst)]])).toBe(before);
    });

    it("skips properties that fail validation and ignores their values", () => {
      const dst = new Y.Doc();
      writeImportedDatabase(
        dst,
        {
          properties: [
            { id: "good", name: "Good", type: "text", rank: "a" },
            { id: "bad", name: "Bad", type: "mystery", rank: "b" },
          ],
          views: [],
          settings: {},
          rows: [{ page: { id: "r", title: "R", kind: "page", children: [] }, values: { good: "yes", bad: "no" } }],
        },
        new Map([["r", "new-r"]]),
      );
      expect(readProperties(dst).map((p) => p.id)).toEqual(["good"]);
      expect(readRows(dst).get("new-r")!.values).toEqual({ good: "yes" });
    });
  });

  it("imports a page tree together with its database end to end", () => {
    const { doc: src } = sourceDatabase();
    const workspace = new Y.Doc();
    const database: ManifestPage = {
      id: "db",
      title: "Tasks",
      kind: "database",
      children: [],
      database: manifestDatabase(src),
    };
    const rowPages = database.database!.rows.map((r) => r.page);
    const toImport = (page: ManifestPage): ImportPage => ({ key: page.id, title: page.title, kind: page.kind, children: [] });
    const { ids } = createImportedPages(workspace, [{ ...toImport(database), children: rowPages.map(toImport) }], { parentId: null, createdBy: "me" });
    const dst = new Y.Doc();
    writeImportedDatabase(dst, database.database!, ids);
    expect([...readRows(dst).keys()].sort()).toEqual(ROWS.map((id) => ids.get(id)!).sort());
    expect(childrenOf(readPages(workspace), ids.get("db")!).map((p) => p.title)).toEqual(ROWS.map((id) => `Title ${id}`));
  });
});
