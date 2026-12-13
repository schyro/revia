import type * as Y from "yjs";
import { strToU8, zipSync } from "fflate";
import { yXmlFragmentToBlocks } from "@blocknote/core/yjs";
import {
  childrenOf,
  docName,
  encodePath,
  formatCellValue,
  MANIFEST_FILE,
  MANIFEST_FORMAT,
  MANIFEST_VERSION,
  readDatabaseSchemaJson,
  readProperties,
  readRows,
  relativePath,
  safeFileName,
  toCsv,
  type ExportManifest,
  type ManifestPage,
  type PageMeta,
  type PropertyDefinition,
} from "@revia/core";
import { headlessEditor, type HeadlessBlock } from "./headless";
import { blocksToHtml, blocksToMarkdown, escapeHtml, htmlDocument, type SerializeContext } from "./serialize";
import { translate } from "../i18n";

export type ExportFormat = "markdown" | "html" | "pdf";

/** Where an export reads from; the app passes its live docs, tests pass in-memory ones. */
export type ExportSource = {
  pages: readonly PageMeta[];
  /** Opens a doc by name (loaded and, if possible, synced). Call `release` when done. */
  openDoc(name: string): Promise<{ doc: Y.Doc; release(): void }>;
  personName(userId: string): string;
  /**
   * Bytes of an uploaded image block url (`revia-local-image:` or `revia-asset:`), or undefined when
   * they cannot be had (offline, deleted). Without it, uploaded images export as their alt text.
   */
  readImage?(url: string): Promise<Blob | undefined>;
};

export type ExportFile = { fileName: string; mime: string; data: Uint8Array };

/** A page of the export with everything loaded and its paths assigned. */
type Node = {
  page: PageMeta;
  /** Readable file of the page (none for folders). */
  file: string | null;
  /** Folder holding the children. */
  folder: string;
  blocks: HeadlessBlock[];
  children: Node[];
  database: {
    properties: PropertyDefinition[];
    schema: ReturnType<typeof readDatabaseSchemaJson>;
    values: Map<string, Record<string, unknown>>;
    csv: string;
  } | null;
};

/** Image types an export packages, with their file extensions. */
const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/bmp": "bmp",
};
const UPLOADED_IMAGE = /^revia-(?:local-image|asset):/;
const IMAGE_DIR = "images";

/** An uploaded image whose bytes were obtained, with the zip path it gets in a zip export. */
type ExportImage = { path: string; mime: string; bytes: Uint8Array };

/** Source of an image block's url, for a page file at zip path `from`. Null leaves the block's own url rules. */
type ImageResolver = (url: string, from: string) => string | null;

async function blobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") return new Uint8Array(await blob.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return Array.from(digest, (n) => n.toString(16).padStart(2, "0")).join("");
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function collectImageUrls(value: unknown, out: Set<string>) {
  if (Array.isArray(value)) {
    for (const item of value) collectImageUrls(item, out);
    return;
  }
  if (!value || typeof value !== "object") return;
  const node = value as { type?: unknown; props?: { url?: unknown }; children?: unknown };
  if (node.type === "image" && typeof node.props?.url === "string" && UPLOADED_IMAGE.test(node.props.url)) out.add(node.props.url);
  collectImageUrls(node.children, out);
}

/**
 * Reads the bytes of every uploaded image the nodes use. Identical bytes share one `images/<hash>.<ext>`
 * entry; images that cannot be read, or are not a known image type, are left out (they export as text).
 */
async function loadImages(source: ExportSource, nodes: Node[]): Promise<Map<string, ExportImage>> {
  const urls = new Set<string>();
  for (const node of nodes) collectImageUrls(node.blocks, urls);
  const images = new Map<string, ExportImage>();
  if (!source.readImage || urls.size === 0) return images;
  const read = source.readImage;
  const byHash = new Map<string, ExportImage>();
  const found = new Map<string, ExportImage>();
  await Promise.all(
    [...urls].map(async (url) => {
      try {
        const blob = await read(url);
        const ext = blob ? IMAGE_EXTENSIONS[blob.type] : undefined;
        if (!blob || !ext) return;
        const bytes = await blobBytes(blob);
        if (bytes.length === 0) return;
        const hash = await sha256Hex(bytes);
        let image = byHash.get(hash);
        if (!image) byHash.set(hash, (image = { path: `${IMAGE_DIR}/${hash.slice(0, 16)}.${ext}`, mime: blob.type, bytes }));
        found.set(url, image);
      } catch (error) {
        console.warn("Could not read an image for the export", error);
      }
    }),
  );
  // Reads finish in any order; the result follows the order of appearance, so exports are deterministic.
  for (const url of urls) if (found.has(url)) images.set(url, found.get(url)!);
  return images;
}

/** Resolver that embeds each image as a `data:` URL the exporter generated (self-contained HTML). */
function embeddedImages(images: Map<string, ExportImage>): ImageResolver {
  const cache = new Map<ExportImage, string>();
  return (url) => {
    const image = images.get(url);
    if (!image) return null;
    let dataUrl = cache.get(image);
    if (!dataUrl) cache.set(image, (dataUrl = `data:${image.mime};base64,${base64(image.bytes)}`));
    return dataUrl;
  };
}

/** Resolver that links each image by its path relative to the page file. */
function linkedImages(images: Map<string, ExportImage>): ImageResolver {
  return (url, from) => {
    const image = images.get(url);
    return image ? encodePath(relativePath(from, image.path)) : null;
  };
}

function titleOf(page: PageMeta): string {
  return page.title.trim() || translate("common.untitled");
}

/** Rows of a database page in row rank order (rows without an entry last), templates and archived rows left out. */
function rowsOf(pages: readonly PageMeta[], databaseId: string, rows: Map<string, { rank: string }>): PageMeta[] {
  return childrenOf([...pages], databaseId).sort((a, b) => {
    const ra = rows.get(a.id)?.rank ?? "~";
    const rb = rows.get(b.id)?.rank ?? "~";
    return ra < rb ? -1 : ra > rb ? 1 : a.id < b.id ? -1 : 1;
  });
}

/**
 * `base`, or `base (2)`, `base (3)`…: the first stem that is free among siblings both as a
 * folder name and with each of `exts`. Names compare without case, as on Windows.
 */
function reserveStem(taken: Set<string>, base: string, exts: string[]): string {
  const names = (stem: string) => [stem, ...exts.map((ext) => stem + ext)].map((n) => n.toLowerCase());
  let stem = base;
  for (let n = 2; names(stem).some((name) => taken.has(name)); n += 1) stem = `${base} (${n})`;
  for (const name of names(stem)) taken.add(name);
  return stem;
}

async function readBlocks(source: ExportSource, pageId: string): Promise<HeadlessBlock[]> {
  const { doc, release } = await source.openDoc(docName.page(pageId));
  try {
    return yXmlFragmentToBlocks(headlessEditor(), doc.getXmlFragment("content")) as HeadlessBlock[];
  } finally {
    release();
  }
}

/**
 * Loads a page and (with `includeSubpages`) its subpages, assigning each a file in `dir`.
 * A database always comes with its rows. `ext` is the readable file extension.
 */
async function load(
  source: ExportSource,
  page: PageMeta,
  dir: string,
  taken: Set<string>,
  ext: string,
  includeSubpages: boolean,
): Promise<Node> {
  const prefix = dir ? `${dir}/` : "";
  const isFolder = page.kind === "page" && page.folder === true;
  // The file, the CSV and the children's folder share one base name, like Notion's export.
  const stem = reserveStem(taken, safeFileName(page.title), [ext, ".csv"]);
  const file = isFolder ? null : `${prefix}${stem}${ext}`;
  const folder = `${prefix}${stem}`;
  const childTaken = new Set<string>();

  if (page.kind === "database") {
    const { doc, release } = await source.openDoc(docName.database(page.id));
    let node: Node;
    let rows: PageMeta[];
    try {
      const properties = readProperties(doc);
      const rowData = readRows(doc);
      const schema = readDatabaseSchemaJson(doc);
      rows = rowsOf(source.pages, page.id, rowData);
      const values = new Map(rows.map((row) => [row.id, rowData.get(row.id)?.values ?? {}]));
      node = { page, file, folder, blocks: [], children: [], database: { properties, schema, values, csv: `${prefix}${stem}.csv` } };
    } finally {
      // Released before the rows load, so a capped `openDoc` cannot wait on itself.
      release();
    }
    // Names are reserved synchronously at the start of each `load`, so they follow rank order.
    node.children = await Promise.all(rows.map((row) => load(source, row, folder, childTaken, ext, includeSubpages)));
    return node;
  }

  const children = includeSubpages ? childrenOf([...source.pages], page.id) : [];
  const [blocks, loaded] = await Promise.all([
    isFolder ? Promise.resolve([]) : readBlocks(source, page.id),
    Promise.all(children.map((child) => load(source, child, folder, childTaken, ext, includeSubpages))),
  ]);
  return { page, file, folder, blocks, children: loaded, database: null };
}

/** Runs at most `limit` calls of `open` at a time; waiting for sync can take seconds per doc. */
function capped(open: ExportSource["openDoc"], limit: number): ExportSource["openDoc"] {
  let active = 0;
  const queue: (() => void)[] = [];
  return async (name) => {
    if (active >= limit) await new Promise<void>((resolve) => queue.push(resolve));
    active += 1;
    try {
      return await open(name);
    } finally {
      active -= 1;
      queue.shift()?.();
    }
  };
}

function flatten(nodes: Node[], out: Node[] = []): Node[] {
  for (const node of nodes) {
    out.push(node);
    flatten(node.children, out);
  }
  return out;
}

function context(
  source: ExportSource,
  href: (pageId: string) => string | null,
  imageSrc?: (url: string) => string | null,
): SerializeContext {
  const byId = new Map(source.pages.map((page) => [page.id, page]));
  return {
    pageHref: href,
    pageTitle: (id) => {
      const page = byId.get(id);
      return page ? titleOf(page) : translate("common.untitled");
    },
    personName: source.personName,
    ...(imageSrc ? { imageSrc } : {}),
  };
}

/** Header and cell texts of a database's table: the title first, then every property. */
function tableOf(node: Node, personName: (id: string) => string): { header: string[]; rows: { node: Node; cells: string[] }[] } {
  const database = node.database!;
  return {
    header: [translate("common.title"), ...database.properties.map((p) => p.name)],
    rows: node.children.map((row) => ({
      node: row,
      cells: [
        titleOf(row.page),
        ...database.properties.map((p) => formatCellValue(p, database.values.get(row.page.id)?.[p.id], personName)),
      ],
    })),
  };
}

function markdownCell(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
}

function markdownTable(header: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  return [line(header.map(markdownCell)), line(header.map(() => "---")), ...rows.map(line)].join("\n") + "\n";
}

function databaseMarkdown(node: Node, from: string, source: ExportSource): string {
  const { header, rows } = tableOf(node, source.personName);
  const body = rows.map(({ node: row, cells }) => {
    const [title, ...rest] = cells.map(markdownCell);
    const link = row.file ? `[${title}](${encodePath(relativePath(from, row.file))})` : title!;
    return [link, ...rest];
  });
  return markdownTable(header, body);
}

function databaseHtml(node: Node, href: (row: Node) => string | null, source: ExportSource): string {
  const { header, rows } = tableOf(node, source.personName);
  const head = `<tr>${header.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr>`;
  const body = rows
    .map(({ node: row, cells }) => {
      const [title, ...rest] = cells;
      const target = href(row);
      const first = target ? `<a href="${escapeHtml(target)}">${escapeHtml(title!)}</a>` : escapeHtml(title!);
      return `<tr><td>${first}</td>${rest.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`;
    })
    .join("");
  return `<table class="database"><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

function pageHeading(page: PageMeta): string {
  const icon = page.icon && !page.iconName ? `${page.icon} ` : "";
  return `${icon}${titleOf(page)}`;
}

function markdownOf(node: Node, source: ExportSource, files: Map<string, string>, images: ImageResolver): string {
  const from = node.file!;
  const href = (id: string) => {
    const target = files.get(id);
    return target ? encodePath(relativePath(from, target)) : null;
  };
  const body = node.database
    ? databaseMarkdown(node, from, source)
    : blocksToMarkdown(node.blocks, context(source, href, (url) => images(url, from)));
  return `# ${markdownCell(pageHeading(node.page))}\n\n${body}`;
}

function htmlOf(node: Node, source: ExportSource, files: Map<string, string>, images: ImageResolver): string {
  const from = node.file!;
  const href = (id: string) => {
    const target = files.get(id);
    return target ? encodePath(relativePath(from, target)) : null;
  };
  const body = node.database
    ? databaseHtml(node, (row) => (row.file ? encodePath(relativePath(from, row.file)) : null), source)
    : blocksToHtml(node.blocks, context(source, href, (url) => images(url, from)));
  return htmlDocument(titleOf(node.page), `<h1 class="page-title">${escapeHtml(pageHeading(node.page))}</h1>\n${body}`);
}

function manifestPage(node: Node): ManifestPage {
  const { page } = node;
  const entry: ManifestPage = {
    id: page.id,
    title: page.title,
    kind: page.kind,
    children: [],
    ...(page.icon !== undefined ? { icon: page.icon } : {}),
    ...(page.iconName !== undefined ? { iconName: page.iconName } : {}),
    ...(page.color !== undefined ? { color: page.color } : {}),
    ...(page.folder ? { folder: true } : {}),
    ...(node.file ? { file: node.file } : {}),
  };
  if (node.database) {
    entry.database = {
      ...node.database.schema,
      rows: node.children.map((row) => ({ page: manifestPage(row), values: node.database!.values.get(row.page.id) ?? {} })),
    };
  } else {
    if (!(page.kind === "page" && page.folder)) entry.blocks = node.blocks;
    entry.children = node.children.map(manifestPage);
  }
  return entry;
}

/** Combined HTML of every page, one after the other, for printing to PDF. */
function printHtml(nodes: Node[], source: ExportSource, images: ImageResolver): string {
  const all = flatten(nodes).filter((node) => node.file !== null);
  const included = new Set(all.map((node) => node.page.id));
  const href = (id: string) => (included.has(id) ? `#page-${id}` : null);
  const sections = all.map((node, index) => {
    const body = node.database
      ? databaseHtml(node, (row) => href(row.page.id), source)
      : blocksToHtml(node.blocks, context(source, href, (url) => images(url, "")));
    const cls = index > 0 ? ` class="page-break"` : "";
    return `<section id="page-${escapeHtml(node.page.id)}"${cls}><h1 class="page-title">${escapeHtml(pageHeading(node.page))}</h1>\n${body}</section>`;
  });
  return htmlDocument(titleOf(nodes[0]!.page), sections.join("\n"));
}

/**
 * Exports a page as Markdown, HTML or (printable) HTML for PDF. A page without exported
 * subpages becomes one file; anything with subpages or database rows becomes a zip with
 * the readable files, CSVs for databases and the `revia.json` manifest.
 *
 * Uploaded images (`source.readImage`) are embedded as `data:` URLs in single-file HTML and in the PDF
 * print HTML. Any zip packs them once each under `images/` and links them relative to each page file;
 * a Markdown page with at least one such image becomes a zip too, since Markdown cannot embed them.
 */
export async function buildExport(
  source: ExportSource,
  pageId: string,
  opts: { format: ExportFormat; includeSubpages: boolean },
): Promise<ExportFile> {
  const page = source.pages.find((p) => p.id === pageId);
  if (!page) throw new Error(translate("pages.notFound", { id: pageId }));
  const ext = opts.format === "markdown" ? ".md" : ".html";
  source = { ...source, openDoc: capped(source.openDoc, 8) };
  const root = await load(source, page, "", new Set(), ext, opts.includeSubpages);
  const name = safeFileName(page.title);

  if (opts.format === "pdf") {
    const images = await loadImages(source, flatten([root]));
    return { fileName: `${name}.pdf`, mime: "text/html", data: strToU8(printHtml([root], source, embeddedImages(images))) };
  }

  const nodes = flatten([root]);
  const images = await loadImages(source, nodes);
  const single = nodes.length === 1 && root.file !== null && !root.database;
  const asZip = !single || (opts.format === "markdown" && images.size > 0);
  const resolveImage = asZip ? linkedImages(images) : embeddedImages(images);
  const files = new Map<string, string>();
  for (const node of nodes) if (node.file) files.set(node.page.id, node.file);
  const render = (node: Node) =>
    opts.format === "markdown" ? markdownOf(node, source, files, resolveImage) : htmlOf(node, source, files, resolveImage);

  if (!asZip && root.file) {
    const mime = opts.format === "markdown" ? "text/markdown" : "text/html";
    return { fileName: root.file, mime, data: strToU8(render(root)) };
  }

  const zip: Record<string, Uint8Array> = {};
  for (const node of nodes) {
    if (node.file) zip[node.file] = strToU8(render(node));
    if (node.database) {
      const { header, rows } = tableOf(node, source.personName);
      zip[node.database.csv] = strToU8(`\ufeff${toCsv([header, ...rows.map((r) => r.cells)])}`);
    }
  }
  for (const image of new Set(images.values())) zip[image.path] = image.bytes;
  const manifest: ExportManifest = {
    format: MANIFEST_FORMAT,
    version: MANIFEST_VERSION,
    exportedAt: Date.now(),
    pages: [manifestPage(root)],
    ...(images.size > 0 ? { images: Object.fromEntries([...images].map(([url, image]) => [url, image.path])) } : {}),
  };
  zip[MANIFEST_FILE] = strToU8(JSON.stringify(manifest));
  return { fileName: `${name}.zip`, mime: "application/zip", data: zipSync(zip) };
}
