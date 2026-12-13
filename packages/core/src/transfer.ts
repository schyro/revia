import * as Y from "yjs";
import { z } from "zod";
import { rankBetween } from "./order";
import { readValue } from "./database";
import { PropertyDefinition } from "./schema";
import { childrenOf, readPages } from "./workspace";

// Export and import of pages (see the desktop app's lib/transfer). An export is either a
// single Markdown/HTML file or a zip laid out like Notion's export, plus `revia.json`, a
// manifest that lets Revia import its own export without loss. Import always builds new
// pages and fresh docs; it never restores an existing doc's history.

// The core tsconfig has neither DOM nor Node typings; every supported runtime provides this global.
declare const crypto: { randomUUID(): string };

// ---------------------------------------------------------------------------
// File names

const RESERVED_NAMES = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

/**
 * A file or folder name for `title` that every desktop file system accepts: no path
 * separators, Windows-reserved characters or names, control characters, or trailing dots
 * and spaces, and at most `maxLength` UTF-16 units. Empty titles become "Untitled".
 */
export function safeFileName(title: string, maxLength = 80): string {
  let name = title
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (name.length > maxLength) name = name.slice(0, maxLength);
  // A cut can split a surrogate pair.
  name = name.replace(/[\ud800-\udbff]$/, "");
  name = name.replace(/[. ]+$/, "").trim();
  if (!name) name = "Untitled";
  if (RESERVED_NAMES.test(name)) name = `${name}_`;
  return name;
}

/**
 * `base + ext`, or `base (2) + ext`, `base (3) + ext`… when a sibling already took the
 * name. Comparison ignores case, as on Windows. Records the result in `taken`.
 */
export function uniqueFileName(taken: Set<string>, base: string, ext: string): string {
  let candidate = base + ext;
  for (let n = 2; taken.has(candidate.toLowerCase()); n += 1) candidate = `${base} (${n})${ext}`;
  taken.add(candidate.toLowerCase());
  return candidate;
}

/** A relative path as a link target: each segment percent-encoded. */
export function encodePath(path: string): string {
  return path
    .split("/")
    .map((segment) => (segment === ".." || segment === "." ? segment : encodeURIComponent(segment)))
    .join("/");
}

/** The relative path from the folder of file `from` to file `to` (both zip paths). */
export function relativePath(from: string, to: string): string {
  const fromDir = from.split("/").slice(0, -1);
  const target = to.split("/");
  let common = 0;
  while (common < fromDir.length && common < target.length - 1 && fromDir[common] === target[common]) common += 1;
  return [...fromDir.slice(common).map(() => ".."), ...target.slice(common)].join("/");
}

// ---------------------------------------------------------------------------
// CSV (RFC 4180)

/** CSV text with CRLF line ends. Fields are quoted when they contain a quote, comma or line break. */
export function toCsv(rows: readonly (readonly string[])[]): string {
  const field = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  return rows.map((row) => row.map(field).join(",")).join("\r\n") + "\r\n";
}

/** Parses CSV text (a leading byte order mark is ignored). Quoted fields may span lines. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = text.startsWith("﻿") ? 1 : 0;
  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };
  for (; i < text.length; i += 1) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else quoted = false;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === ",") endField();
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i += 1;
      endRow();
    } else field += c;
  }
  if (field !== "" || row.length > 0) endRow();
  return rows;
}

/**
 * A row value as people read it in a CSV cell: option names instead of ids, person names
 * (from `personName`), ISO dates, "Yes"/"No" for checkboxes. Invalid values are empty.
 */
export function formatCellValue(
  property: PropertyDefinition,
  raw: unknown,
  personName: (userId: string) => string,
): string {
  const value = readValue(property, raw);
  if (value === undefined) return "";
  const optionName = (id: string) => property.options?.find((option) => option.id === id)?.name ?? "";
  switch (property.type) {
    case "select":
    case "status":
      return optionName(value as string);
    case "multiSelect":
      return (value as string[]).map(optionName).join(", ");
    case "person":
      return (value as string[]).map(personName).join(", ");
    case "checkbox":
      return value ? "Yes" : "No";
    case "number":
      return String(value);
    default:
      return value as string;
  }
}

// ---------------------------------------------------------------------------
// Manifest

/** Name of the manifest file at the root of an export zip. */
export const MANIFEST_FILE = "revia.json";
export const MANIFEST_FORMAT = "revia-export";
export const MANIFEST_VERSION = 1;

/** A raw database doc entry (property or view) as plain JSON, keyed fields kept as written. */
const RawEntry = z.looseObject({ id: z.string() });

export type ManifestRow = { page: ManifestPage; values: Record<string, unknown> };

export type ManifestDatabase = {
  /** Property entries as stored (ids, ranks, options with colors). */
  properties: z.infer<typeof RawEntry>[];
  /** View entries as stored (grouping, hidden properties, filters, sorts). */
  views: z.infer<typeof RawEntry>[];
  settings: Record<string, unknown>;
  /** Rows in rank order, each a page with its raw values keyed by property id. */
  rows: ManifestRow[];
};

export type ManifestPage = {
  /** The page id at export time; import maps it to a new id. */
  id: string;
  title: string;
  icon?: string | undefined;
  iconName?: string | undefined;
  color?: string | undefined;
  kind: "page" | "database";
  folder?: boolean | undefined;
  /** Path of the page's readable file in the zip (`.md` or `.html`), if it has one. */
  file?: string | undefined;
  /** BlockNote block JSON of the page content (pages that are not folders). */
  blocks?: unknown[] | undefined;
  /** Subpages in rank order. */
  children: ManifestPage[];
  database?: ManifestDatabase | undefined;
};

const optionalString = z.string().optional().catch(undefined);

export const ManifestPage: z.ZodType<ManifestPage> = z.lazy(() =>
  z.object({
    id: z.string(),
    title: z.string().catch(""),
    icon: optionalString,
    iconName: optionalString,
    color: optionalString,
    kind: z.enum(["page", "database"]),
    folder: z.boolean().optional().catch(undefined),
    file: optionalString,
    blocks: z.array(z.unknown()).optional().catch(undefined),
    children: z.array(ManifestPage).catch([]).default([]),
    database: ManifestDatabase.optional().catch(undefined),
  }),
);

export const ManifestDatabase: z.ZodType<ManifestDatabase> = z.lazy(() =>
  z.object({
    properties: z.array(RawEntry).catch([]),
    views: z.array(RawEntry).catch([]),
    settings: z.record(z.string(), z.unknown()).catch({}),
    rows: z.array(z.object({ page: ManifestPage, values: z.record(z.string(), z.unknown()).catch({}) })).catch([]),
  }),
);

export const ExportManifest = z.looseObject({
  format: z.literal(MANIFEST_FORMAT),
  version: z.literal(MANIFEST_VERSION),
  exportedAt: z.number(),
  /** The exported pages (usually one), with their subpages. */
  pages: z.array(ManifestPage),
  /**
   * Uploaded images packaged in the zip: the original block url (`revia-local-image:...` or
   * `revia-asset:...`) to the image's path in the zip. Absent in older exports and in zips without images.
   */
  images: z.record(z.string(), z.string()).optional().catch(undefined),
});
export type ExportManifest = z.infer<typeof ExportManifest>;

/** Raw property and view entries and settings of a database doc, for the manifest. */
export function readDatabaseSchemaJson(doc: Y.Doc): Omit<ManifestDatabase, "rows"> {
  const entries = (name: string) => {
    const result: z.infer<typeof RawEntry>[] = [];
    doc.getMap<Y.Map<unknown>>(name).forEach((entry, id) => {
      if (entry instanceof Y.Map) result.push({ ...(entry.toJSON() as Record<string, unknown>), id });
    });
    return result;
  };
  return {
    properties: entries("properties"),
    views: entries("views"),
    settings: doc.getMap<unknown>("settings").toJSON() as Record<string, unknown>,
  };
}

// ---------------------------------------------------------------------------
// Import

/** One page to create on import, with its subpages (and rows, for a database) in order. */
export type ImportPage = {
  /** Identifies the page within the import (the exported id, or a file path). */
  key: string;
  title: string;
  icon?: string | undefined;
  iconName?: string | undefined;
  color?: string | undefined;
  kind: "page" | "database";
  folder?: boolean | undefined;
  children: ImportPage[];
};

export type ImportedEntry = { key: string; id: string; kind: "page" | "database"; folder: boolean };

/**
 * Creates the workspace entries of `roots` (and everything below them) under `parentId`,
 * after its last child, in one transaction. Returns every created entry, the first root
 * first, and the map from import keys to new page ids.
 */
export function createImportedPages(
  doc: Y.Doc,
  roots: readonly ImportPage[],
  opts: { parentId: string | null; createdBy: string },
): { entries: ImportedEntry[]; ids: Map<string, string> } {
  const entries: ImportedEntry[] = [];
  const ids = new Map<string, string>();
  const pages = doc.getMap<Y.Map<unknown>>("pages");
  const now = Date.now();

  const create = (page: ImportPage, parentId: string | null, rank: string) => {
    const id = crypto.randomUUID();
    const entry = new Y.Map<unknown>();
    pages.set(id, entry);
    entry.set("id", id);
    entry.set("title", page.title);
    if (page.icon) entry.set("icon", page.icon);
    if (page.iconName) entry.set("iconName", page.iconName);
    if (page.color) entry.set("color", page.color);
    entry.set("parentId", parentId);
    entry.set("rank", rank);
    entry.set("kind", page.kind);
    entry.set("createdAt", now);
    entry.set("createdBy", opts.createdBy);
    entry.set("archived", false);
    const folder = page.kind === "page" && page.folder === true;
    if (folder) entry.set("folder", true);
    entries.push({ key: page.key, id, kind: page.kind, folder });
    if (!ids.has(page.key)) ids.set(page.key, id);
    // The children are the only ones below the new page, so they rank from scratch.
    let previous: string | null = null;
    for (const child of page.children) {
      previous = rankBetween(previous, null);
      create(child, id, previous);
    }
  };

  doc.transact(() => {
    const siblings = childrenOf(readPages(doc), opts.parentId, { includeArchived: true, includeTemplates: true });
    let previous = siblings[siblings.length - 1]?.rank ?? null;
    for (const root of roots) {
      previous = rankBetween(previous, null);
      create(root, opts.parentId, previous);
    }
  });
  return { entries, ids };
}

/**
 * Fills an empty, new database doc from a manifest database: properties, views and
 * settings with their ids, and one row entry per row whose page was created (`rowIds`:
 * exported row id to new page id), in manifest order. Values are checked against their
 * property; no `assignedBy` is written, so importing notifies nobody (ADR 0010).
 */
export function writeImportedDatabase(
  doc: Y.Doc,
  database: ManifestDatabase,
  rowIds: ReadonlyMap<string, string>,
): void {
  const toMap = (json: Record<string, unknown>) => {
    const map = new Y.Map<unknown>();
    for (const [key, value] of Object.entries(json)) if (value !== undefined) map.set(key, value);
    return map;
  };
  doc.transact(() => {
    const properties = doc.getMap<Y.Map<unknown>>("properties");
    const definitions: PropertyDefinition[] = [];
    for (const entry of database.properties) {
      const parsed = PropertyDefinition.safeParse(entry);
      if (!parsed.success || properties.has(entry.id)) continue;
      properties.set(entry.id, toMap(entry));
      definitions.push(parsed.data);
    }
    const views = doc.getMap<Y.Map<unknown>>("views");
    for (const entry of database.views) if (!views.has(entry.id)) views.set(entry.id, toMap(entry));
    const settings = doc.getMap<unknown>("settings");
    for (const [key, value] of Object.entries(database.settings)) if (value !== undefined) settings.set(key, value);

    const rows = doc.getMap<Y.Map<unknown>>("rows");
    let previous: string | null = null;
    for (const row of database.rows) {
      const id = rowIds.get(row.page.id);
      if (!id || rows.has(id)) continue;
      const entry = new Y.Map<unknown>();
      rows.set(id, entry);
      previous = rankBetween(previous, null);
      entry.set("rank", previous);
      const values = new Y.Map<unknown>();
      entry.set("values", values);
      for (const property of definitions) {
        const value = readValue(property, row.values[property.id]);
        if (value !== undefined) values.set(property.id, value);
      }
    }
  });
}
