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
import { safeUrl } from "./serialize";
import { translate } from "../i18n";

/** A file the user picked. */
export type ImportFile = { name: string; data: Uint8Array };

/** What an import will create: the page tree, and each page's content by import key. */
export type ImportPlan = {
  roots: ImportPage[];
  blocks: Map<string, unknown[]>;
  databases: Map<string, ManifestDatabase>;
  /** Bytes of the zip's images that blocks refer to (as `IMPORT_IMAGE` urls), by zip path. */
  images: Map<string, Uint8Array>;
};

/** Prefix of a block image url that points at an image packaged in the import (followed by its zip path). */
const IMPORT_IMAGE = "revia-import-image:";

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
};

const imageType = (path: string): string | undefined => IMAGE_TYPES[/\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ""];

/** Copy of `blocks` where each image block url that `resolve` maps to a zip path points at `IMPORT_IMAGE`. */
function pointImages(blocks: unknown[], resolve: (url: string) => string | null): unknown[] {
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (!value || typeof value !== "object") return value;
    const node = value as Record<string, unknown>;
    const copy: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(node)) copy[key] = visit(child);
    const props = node.props;
    if (node.type === "image" && props && typeof props === "object" && typeof (props as Record<string, unknown>).url === "string") {
      const path = resolve((props as { url: string }).url);
      if (path !== null) copy.props = { ...(copy.props as Record<string, unknown>), url: IMPORT_IMAGE + path };
    }
    return copy;
  };
  return blocks.map(visit);
}

/** Largest zip (unpacked) or Markdown file an import accepts. */
export const MAX_IMPORT_BYTES = 200 * 1024 * 1024;

export class ImportError extends Error {}

// ---------------------------------------------------------------------------
// Planning

function planFromManifest(manifest: ExportManifest, files: Map<string, Uint8Array>): ImportPlan {
  const blocks = new Map<string, unknown[]>();
  const images = new Map<string, Uint8Array>();
  // Original block url -> zip path, for the images the zip carries. Anything else is ignored.
  const packed = new Map<string, string>();
  for (const [url, name] of Object.entries(manifest.images ?? {})) {
    const path = normalizePath(name);
    const bytes = path !== null && imageType(path) ? files.get(path) : undefined;
    if (path !== null && bytes) {
      packed.set(url, path);
      images.set(path, bytes);
    }
  }
  const databases = new Map<string, ManifestDatabase>();
  const seen = new Set<string>();
  const convert = (page: ManifestPage): ImportPage | null => {
    // A page listed twice would be created twice under the same key; keep the first.
    if (seen.has(page.id)) return null;
    seen.add(page.id);
    const children = page.database ? page.database.rows.map((row) => row.page) : page.children;
    if (page.database) databases.set(page.id, page.database);
    else if (page.blocks && !page.folder) blocks.set(page.id, packed.size ? pointImages(page.blocks, (url) => packed.get(url) ?? null) : page.blocks);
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
  return { roots, blocks, databases, images };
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

/** Points image blocks whose relative url names an image file of the import at that file (collected in `images`). */
function linkImages(blocks: unknown[], from: string, files: Map<string, Uint8Array>, images: Map<string, Uint8Array>): unknown[] {
  const dir = from.split("/").slice(0, -1).join("/");
  return pointImages(blocks, (href) => {
    if (MD_LINK_SCHEME.test(href) || href.startsWith("#")) return null;
    let decoded: string;
    try {
      decoded = decodeURIComponent(href.split("#")[0]!);
    } catch {
      return null;
    }
    const path = normalizePath(dir ? `${dir}/${decoded}` : decoded);
    const bytes = path !== null && imageType(path) ? files.get(path) : undefined;
    if (path === null || !bytes) return null;
    images.set(path, bytes);
    return path;
  });
}

/** Pages from loose Markdown files: `X.md` with an `X/` folder holds that folder's pages. */
function planFromMarkdown(files: Map<string, Uint8Array>): ImportPlan {
  const markdown = [...files.keys()].filter((path) => /\.(md|markdown)$/i.test(path)).sort();
  const paths = new Set(markdown);
  const blocks = new Map<string, unknown[]>();
  const pages = new Map<string, ImportPage>();
  const folders = new Map<string, ImportPage>();
  const roots: ImportPage[] = [];
  const images = new Map<string, Uint8Array>();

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
    blocks.set(path, linkImages(linkPages(parsed.blocks, path, paths), path, files, images));
    holder(path.split("/").slice(0, -1).join("/")).push(page);
    return page;
  };

  for (const path of markdown) pageFor(path);
  return { roots, blocks, databases: new Map(), images };
}

function unzip(data: Uint8Array): Map<string, Uint8Array> {
  let total = 0;
  const entries = unzipSync(data, {
    filter: (file) => {
      total += file.originalSize;
      if (total > MAX_IMPORT_BYTES) throw new ImportError(translate("transfer.zipTooLarge"));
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
export function planImport(picked: readonly ImportFile[]): ImportPlan[] {
  // Each zip is planned on its own: two zips may share page ids or file paths (the same
  // export picked twice), and their keys must not mix.
  const plans: ImportPlan[] = [];
  const loose = new Map<string, Uint8Array>();
  for (const file of picked) {
    if (file.data.byteLength > MAX_IMPORT_BYTES) throw new ImportError(translate("transfer.importFileTooLarge", { file: file.name }));
    if (/\.zip$/i.test(file.name)) {
      let files: Map<string, Uint8Array>;
      try {
        files = unzip(file.data);
      } catch (error) {
        if (error instanceof ImportError) throw error;
        throw new ImportError(translate("transfer.invalidZip", { file: file.name }));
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
      plans.push(manifest ? planFromManifest(manifest, files) : planFromMarkdown(files));
    } else if (/\.(md|markdown)$/i.test(file.name)) {
      // Loose files of one pick share a namespace, so they can link to each other.
      loose.set(uniqueKey(loose, file.name), file.data);
    } else {
      throw new ImportError(translate("transfer.unsupportedImportFormat", { file: file.name }));
    }
  }
  if (loose.size > 0) plans.push(planFromMarkdown(loose));
  const nonEmpty = plans.filter((plan) => plan.roots.length > 0);
  if (nonEmpty.length === 0) throw new ImportError(translate("transfer.noImportableFiles"));
  return nonEmpty;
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
function isUnsafeLink(value: unknown): value is { content: unknown } {
  if (!value || typeof value !== "object") return false;
  const node = value as Record<string, unknown>;
  if (node.type !== "link") return false;
  const safe = typeof node.href === "string" && safeUrl(node.href) !== null;
  if (safe) return false;
  if (!Array.isArray(node.content)) node.content = [];
  return true;
}

export function prepareBlocks(
  blocks: unknown[],
  ids: ReadonlyMap<string, string>,
  /** Image urls this import stored itself; the only non-web urls media blocks may keep. */
  trusted: ReadonlySet<string> = new Set(),
): HeadlessBlock[] {
  const visit = (value: unknown): unknown => {
    // A link to an unsafe URL (for example `javascript:`) keeps only its text.
    if (Array.isArray(value)) return value.flatMap((item) => (isUnsafeLink(item) ? (item.content as unknown[]) : [item])).map(visit);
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
      // Media blocks keep only safe URLs.
      if (key === "props" && child && typeof child === "object" && typeof (child as Record<string, unknown>).url === "string") {
        const props = { ...(child as Record<string, unknown>) };
        const url = props.url as string;
        props.url = node.type === "image" && trusted.has(url) ? url : (safeUrl(url) ?? "");
        copy[key] = props;
        continue;
      }
      // Block ids are regenerated so a second import of the same file gets its own.
      if (key === "id" && typeof child === "string" && "children" in node) continue;
      copy[key] = visit(child);
    }
    return copy;
  };
  return blocks.map(visit) as HeadlessBlock[];
}

/** Writes blocks into an empty page doc. Invalid block JSON leaves the page empty and returns false. */
export function writePageContent(
  doc: Y.Doc,
  blocks: unknown[],
  ids: ReadonlyMap<string, string>,
  trusted?: ReadonlySet<string>,
): boolean {
  const fragment = doc.getXmlFragment("content");
  if (fragment.length > 0) return false;
  try {
    const prepared = prepareBlocks(blocks, ids, trusted);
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
  /**
   * Stores an image packaged in the import and returns the block url (and name, if it changed) to use.
   * Should validate type and size and may reject; that image then becomes plain text. Without it,
   * packaged images all become plain text.
   */
  saveImage?: (file: File) => Promise<{ url: string; name?: string }>;
  /** Told how many pages stayed empty because their content could not be written. */
  onIncomplete?: (failed: number) => void;
};

/**
 * Stores the images a plan's blocks point at (each distinct file once) and returns the blocks with
 * their urls replaced. An image that cannot be stored becomes a paragraph with its caption or name.
 */
async function restoreImages(plan: ImportPlan, save: ImportTarget["saveImage"], trusted: Set<string>): Promise<Map<string, unknown[]>> {
  if (plan.images.size === 0) return plan.blocks;
  const saved = new Map<string, { url: string; name?: string }>();
  for (const [path, bytes] of plan.images) {
    const type = imageType(path);
    if (!save || !type) continue;
    try {
      const result = await save(new File([bytes as BlobPart], path.split("/").pop()!, { type }));
      saved.set(path, result);
      trusted.add(result.url);
    } catch (error) {
      console.warn(`Could not import the image ${path}`, error);
    }
  }
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (!value || typeof value !== "object") return value;
    const node = value as Record<string, unknown>;
    const props = (node.props && typeof node.props === "object" ? node.props : {}) as Record<string, unknown>;
    if (node.type === "image" && typeof props.url === "string" && props.url.startsWith(IMPORT_IMAGE)) {
      const result = saved.get(props.url.slice(IMPORT_IMAGE.length));
      if (result) return { ...node, props: { ...props, url: result.url, ...(result.name ? { name: result.name } : {}) }, ...(node.children ? { children: visit(node.children) } : {}) };
      const label = [props.caption, props.name].find((text) => typeof text === "string" && text !== "") ?? "";
      return {
        type: "paragraph",
        content: label ? [{ type: "text", text: label, styles: {} }] : [],
        children: visit(node.children ?? []),
      };
    }
    return Object.fromEntries(Object.entries(node).map(([key, child]) => [key, visit(child)]));
  };
  return new Map([...plan.blocks].map(([key, blocks]) => [key, visit(blocks) as unknown[]]));
}

/**
 * Creates the planned pages under `target.parentId` (in one `record` call, so one undo
 * step) and fills their docs. Returns the new root ids in plan order.
 */
export async function runImport(plans: readonly ImportPlan[], target: ImportTarget): Promise<string[]> {
  const create = () =>
    plans.map((plan) => ({
      plan,
      ...createImportedPages(target.workspace, plan.roots, { parentId: target.parentId, createdBy: target.createdBy }),
    }));
  const created = target.record ? target.record(create) : create();
  let failed = 0;
  // Images are stored one plan after the other; a failing image never fails the import.
  const restored = new Map<ImportPlan, Map<string, unknown[]>>();
  const trusted = new Set<string>();
  for (const { plan } of created) restored.set(plan, await restoreImages(plan, target.saveImage, trusted));
  const fills = created.flatMap(({ plan, entries, ids }) =>
    entries
      .filter((entry) => !entry.folder)
      .map(async (entry) => {
        const database = entry.kind === "database" ? plan.databases.get(entry.key) : undefined;
        const blocks = entry.kind === "page" ? restored.get(plan)!.get(entry.key) : undefined;
        if (!database && !blocks) return;
        const name = entry.kind === "database" ? docName.database(entry.id) : docName.page(entry.id);
        const { doc, release } = await target.openDoc(name);
        try {
          if (database) writeImportedDatabase(doc, database, ids);
          else if (blocks && !writePageContent(doc, blocks, ids, trusted)) failed += 1;
        } finally {
          release();
        }
      }),
  );
  await Promise.all(fills);
  if (failed > 0) {
    console.warn(`${failed} imported page(s) could not be filled`);
    target.onIncomplete?.(failed);
  }
  // Roots are the entries created directly under the target, in creation order.
  return created.flatMap(({ plan, ids }) => plan.roots.map((root) => ids.get(root.key)!));
}
