import type * as Y from "yjs";
import { strFromU8, unzipSync } from "fflate";
import { blocksToYXmlFragment } from "@blocknote/core/yjs";
import {
  createImportedPages,
  docName,
  ExportManifest,
  MANIFEST_FILE,
  writeImportedDatabase,
  type ImportPage,
  type ManifestDatabase,
  type ManifestPage,
} from "@revia/core";
import { headlessEditor, type HeadlessBlock } from "./headless";

/** A file the user picked. */
export type ImportFile = { name: string; data: Uint8Array };

/** What an import will create: the page tree, and each page's content by import key. */
export type ImportPlan = {
  roots: ImportPage[];
  blocks: Map<string, unknown[]>;
  databases: Map<string, ManifestDatabase>;
};

/** Largest zip (unpacked) or Markdown file an import accepts. */
export const MAX_IMPORT_BYTES = 200 * 1024 * 1024;

export class ImportError extends Error {}

// ---------------------------------------------------------------------------
// Planning

function planFromManifest(manifest: ExportManifest): ImportPlan {
  const blocks = new Map<string, unknown[]>();
  const databases = new Map<string, ManifestDatabase>();
  const seen = new Set<string>();
  const convert = (page: ManifestPage): ImportPage | null => {
    // A page listed twice would be created twice under the same key; keep the first.
    if (seen.has(page.id)) return null;
    seen.add(page.id);
    const children = page.database ? page.database.rows.map((row) => row.page) : page.children;
    if (page.database) databases.set(page.id, page.database);
    else if (page.blocks && !page.folder) blocks.set(page.id, page.blocks);
    return {
      key: page.id,
      title: page.title,
      icon: page.icon,
      iconName: page.iconName,
      color: page.color,
      kind: page.kind,
      folder: page.kind === "page" && page.folder === true,
      children: children.map(convert).filter((child): child is ImportPage => child !== null),
    };
  };
  const roots = manifest.pages.map(convert).filter((page): page is ImportPage => page !== null);
  return { roots, blocks, databases };
}

const MD_LINK_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** Normalizes a zip path: forward slashes, no `.` segments, `..` resolved. Null if it escapes the root. */
function normalizePath(path: string): string | null {
  const out: string[] = [];
  for (const segment of path.replace(/\\/g, "/").split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(segment);
  }
  return out.join("/");
}

/** Title and blocks of a Markdown file: a first `# ` heading becomes the title, otherwise the file name. */
export function parseMarkdownPage(markdown: string, fileName: string): { title: string; blocks: HeadlessBlock[] } {
  const text = markdown.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const heading = /^# +(.*?)[ \t]*(?:[ \t]#+)?[ \t]*(?:\n|$)/.exec(text.replace(/^\s*\n/, ""));
  const fallback = fileName.replace(/\.(md|markdown)$/i, "");
  const title = heading ? heading[1]!.replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, "$1").trim() : fallback;
  const body = heading ? text.replace(/^\s*\n/, "").slice(heading[0].length) : text;
  const blocks = body.trim() ? headlessEditor().tryParseMarkdownToBlocks(body) : [];
  return { title: title || fallback, blocks };
}

/**
 * Replaces links to other Markdown files of the import (relative paths) with page
 * mentions keyed by the target's path.
 */
function linkPages(blocks: unknown[], from: string, paths: Set<string>): unknown[] {
  const dir = from.split("/").slice(0, -1).join("/");
  const target = (href: string): string | null => {
    if (MD_LINK_SCHEME.test(href) || href.startsWith("#")) return null;
    let decoded: string;
    try {
      decoded = decodeURIComponent(href.split("#")[0]!);
    } catch {
      return null;
    }
    const path = normalizePath(dir ? `${dir}/${decoded}` : decoded);
    return path !== null && paths.has(path) ? path : null;
  };
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (!value || typeof value !== "object") return value;
    const node = value as Record<string, unknown>;
    if (node.type === "link" && typeof node.href === "string") {
      const path = target(node.href);
      if (path) return { type: "mention", props: { kind: "page", id: path } };
    }
    const copy: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(node)) copy[key] = visit(child);
    return copy;
  };
  return blocks.map(visit);
}

/** Pages from loose Markdown files: `X.md` with an `X/` folder holds that folder's pages. */
function planFromMarkdown(files: Map<string, Uint8Array>): ImportPlan {
  const markdown = [...files.keys()].filter((path) => /\.(md|markdown)$/i.test(path)).sort();
  const paths = new Set(markdown);
  const blocks = new Map<string, unknown[]>();
  const pages = new Map<string, ImportPage>();
  const folders = new Map<string, ImportPage>();
  const roots: ImportPage[] = [];

  // The page or folder that holds the entries of directory `dir` ("" = root).
  const holder = (dir: string): ImportPage[] => {
    if (!dir) return roots;
    const asPage = [...paths].find((p) => p.replace(/\.(md|markdown)$/i, "") === dir);
    if (asPage) return pageFor(asPage).children;
    let folder = folders.get(dir);
    if (!folder) {
      const name = dir.split("/").pop()!;
      folder = { key: `${dir}/`, title: name, kind: "page", folder: true, children: [] };
      folders.set(dir, folder);
      holder(dir.split("/").slice(0, -1).join("/")).push(folder);
    }
    return folder.children;
  };

  const pageFor = (path: string): ImportPage => {
    let page = pages.get(path);
    if (page) return page;
    const name = path.split("/").pop()!;
    const parsed = parseMarkdownPage(strFromU8(files.get(path)!), name);
    page = { key: path, title: parsed.title, kind: "page", children: [] };
    pages.set(path, page);
    blocks.set(path, linkPages(parsed.blocks, path, paths));
    holder(path.split("/").slice(0, -1).join("/")).push(page);
    return page;
  };

  for (const path of markdown) pageFor(path);
  return { roots, blocks, databases: new Map() };
}

function unzip(data: Uint8Array): Map<string, Uint8Array> {
  let total = 0;
  const entries = unzipSync(data, {
    filter: (file) => {
      total += file.originalSize;
      if (total > MAX_IMPORT_BYTES) throw new ImportError("The zip is too large to import.");
      return !file.name.endsWith("/");
    },
  });
  const files = new Map<string, Uint8Array>();
  for (const [name, content] of Object.entries(entries)) {
    const path = normalizePath(name);
    if (path && !path.startsWith("__MACOSX/")) files.set(path, content);
  }
  return files;
}

/**
 * Reads the picked files: a Revia export zip (lossless through its manifest), a zip of
 * Markdown files, or Markdown files. Throws `ImportError` when nothing can be imported.
 */
export function planImport(picked: readonly ImportFile[]): ImportPlan {
  const plan: ImportPlan = { roots: [], blocks: new Map(), databases: new Map() };
  const merge = (next: ImportPlan) => {
    plan.roots.push(...next.roots);
    for (const [key, value] of next.blocks) plan.blocks.set(key, value);
    for (const [key, value] of next.databases) plan.databases.set(key, value);
  };
  const loose = new Map<string, Uint8Array>();
  for (const file of picked) {
    if (file.data.byteLength > MAX_IMPORT_BYTES) throw new ImportError(`${file.name} is too large to import.`);
    if (/\.zip$/i.test(file.name)) {
      let files: Map<string, Uint8Array>;
      try {
        files = unzip(file.data);
      } catch (error) {
        if (error instanceof ImportError) throw error;
        throw new ImportError(`${file.name} is not a valid zip file.`);
      }
      const manifestData = files.get(MANIFEST_FILE);
      let manifest: ExportManifest | null = null;
      if (manifestData) {
        try {
          const parsed = ExportManifest.safeParse(JSON.parse(strFromU8(manifestData)));
          if (parsed.success) manifest = parsed.data;
        } catch {
          // Not JSON: fall back to the Markdown files.
        }
      }
      merge(manifest ? planFromManifest(manifest) : planFromMarkdown(files));
    } else if (/\.(md|markdown)$/i.test(file.name)) {
      // Loose files of one pick share a namespace, so they can link to each other.
      loose.set(uniqueKey(loose, file.name), file.data);
    } else {
      throw new ImportError(`${file.name} is not a Markdown or zip file.`);
    }
  }
  if (loose.size > 0) merge(planFromMarkdown(loose));
  if (plan.roots.length === 0) throw new ImportError("There is nothing to import in the chosen files.");
  // Keys must be unique across zips; prefix later duplicates' keys is not needed, as each
  // export uses page ids and loose files use unique names, but two picks of one zip collide.
  return plan;
}

function uniqueKey(map: Map<string, unknown>, name: string): string {
  let key = name;
  for (let n = 2; map.has(key); n += 1) key = name.replace(/(\.[^.]*)?$/, ` (${n})$1`);
  return key;
}

// ---------------------------------------------------------------------------
// Writing

/**
 * Blocks ready for a new page doc: page mentions of imported pages point at their new ids,
 * and person mentions lose their inbox identity (`mentionId`, `by`, `at`), so the import
 * notifies nobody.
 */
export function prepareBlocks(blocks: unknown[], ids: ReadonlyMap<string, string>): HeadlessBlock[] {
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (!value || typeof value !== "object") return value;
    const node = value as Record<string, unknown>;
    if (node.type === "mention") {
      const props = (node.props && typeof node.props === "object" ? node.props : {}) as Record<string, unknown>;
      const id = typeof props.id === "string" ? props.id : "";
      const kind = props.kind === "page" ? "page" : "person";
      return { type: "mention", props: { kind, id: kind === "page" ? (ids.get(id) ?? id) : id } };
    }
    const copy: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(node)) {
      // Block ids are regenerated so a second import of the same file gets its own.
      if (key === "id" && typeof child === "string" && "children" in node) continue;
      copy[key] = visit(child);
    }
    return copy;
  };
  return blocks.map(visit) as HeadlessBlock[];
}

/** Writes blocks into an empty page doc. Invalid block JSON leaves the page empty and returns false. */
export function writePageContent(doc: Y.Doc, blocks: unknown[], ids: ReadonlyMap<string, string>): boolean {
  const fragment = doc.getXmlFragment("content");
  if (fragment.length > 0) return false;
  try {
    const prepared = prepareBlocks(blocks, ids);
    // Converting into a scratch doc first keeps invalid blocks from leaving half a page.
    blocksToYXmlFragment(headlessEditor(), prepared);
    blocksToYXmlFragment(headlessEditor(), prepared, fragment);
    return true;
  } catch (error) {
    console.warn("Could not import a page's content", error);
    return false;
  }
}

export type ImportTarget = {
  workspace: Y.Doc;
  parentId: string | null;
  createdBy: string;
  /** Opens a doc by name, loaded. Call `release` when done. */
  openDoc(name: string): Promise<{ doc: Y.Doc; release(): void }>;
  /** Wraps the creation of the workspace entries (for example in the tree's undo history). */
  record?: <T>(write: () => T) => T;
};

/** Creates the planned pages under `target.parentId` and fills their docs. Returns the new root ids. */
export async function runImport(plan: ImportPlan, target: ImportTarget): Promise<string[]> {
  const create = () => createImportedPages(target.workspace, plan.roots, { parentId: target.parentId, createdBy: target.createdBy });
  const { entries, ids } = target.record ? target.record(create) : create();
  let failed = 0;
  await Promise.all(
    entries
      .filter((entry) => !entry.folder)
      .map(async (entry) => {
        const database = entry.kind === "database" ? plan.databases.get(entry.key) : undefined;
        const blocks = entry.kind === "page" ? plan.blocks.get(entry.key) : undefined;
        if (!database && !blocks) return;
        const name = entry.kind === "database" ? docName.database(entry.id) : docName.page(entry.id);
        const { doc, release } = await target.openDoc(name);
        try {
          if (database) writeImportedDatabase(doc, database, ids);
          else if (blocks && !writePageContent(doc, blocks, ids)) failed += 1;
        } finally {
          release();
        }
      }),
  );
  if (failed > 0) console.warn(`${failed} imported page(s) could not be filled`);
  const rootKeys = new Set(plan.roots.map((root) => root.key));
  return entries.filter((entry, index) => rootKeys.has(entry.key) && entries.findIndex((e) => e.key === entry.key) === index).map((e) => e.id);
}
