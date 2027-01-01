import type { HeadlessEditor } from "./headless";

export type SerializeContext = {
  /** Relative href (already URI-encoded per path segment) of an exported page, or null when the page is not part of the export. */
  pageHref(pageId: string): string | null;
  /** Display title of a page ("Untitled" when empty or unknown). */
  pageTitle(pageId: string): string;
  /** Display name of a person (GitHub login, or the id when unknown). */
  personName(userId: string): string;
  /**
   * Source for an uploaded image (`revia-local-image:` / `revia-asset:` url) that the exporter packaged:
   * a relative path or a `data:image/*` URL it generated itself. Null/absent leaves the usual `safeUrl` rules.
   */
  imageSrc?(url: string): string | null;
};

/** Blocks of the headless editor schema (BlockNote defaults plus the `mention` inline content). */
export type Blocks = HeadlessEditor["document"];

// The serializers read blocks defensively through these loose shapes instead of the deeply generic
// BlockNote types, so a malformed or future block degrades to plain text instead of throwing.
type Styles = Record<string, unknown>;
type Run = { type: "text"; text: string; styles: Styles };
type Link = { type: "link"; href: string; content: Run[] };
type Mention = { type: "mention"; props: Record<string, unknown> };
type Inline = Run | Link | Mention;
type LBlock = { type: string; props: Record<string, unknown>; content?: unknown; children?: LBlock[] };
type Cell = { inline: Inline[]; props: Record<string, unknown> };

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const int = (v: unknown): number | undefined => (typeof v === "number" && Number.isInteger(v) ? v : undefined);

function inlineOf(content: unknown): Inline[] {
  if (typeof content === "string") return content ? [{ type: "text", text: content, styles: {} }] : [];
  return Array.isArray(content) ? (content as Inline[]) : [];
}

function plainText(content: unknown): string {
  return inlineOf(content)
    .map((c) => (c.type === "text" ? c.text : c.type === "link" ? c.content.map((r) => r.text).join("") : ""))
    .join("");
}

function tableRows(content: unknown): Cell[][] {
  if (!content || typeof content !== "object" || (content as { type?: unknown }).type !== "tableContent") return [];
  const rows = (content as { rows?: unknown }).rows;
  if (!Array.isArray(rows)) return [];
  return rows.map((row: { cells?: unknown }) =>
    (Array.isArray(row.cells) ? row.cells : []).map((cell: unknown): Cell => {
      if (Array.isArray(cell)) return { inline: cell as Inline[], props: {} };
      const c = cell as { content?: unknown; props?: Record<string, unknown> };
      return { inline: inlineOf(c?.content), props: c?.props ?? {} };
    }),
  );
}

const SAFE_SCHEMES = new Set(["http", "https", "mailto"]);

/** Returns the URL when it is schemeless (relative) or uses http, https or mailto; otherwise null. */
export function safeUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  // Browsers ignore control characters and whitespace inside a scheme ("java\nscript:").
  // eslint-disable-next-line no-control-regex
  const compact = trimmed.replace(/[\u0000- \u007f-\u009f]/g, "");
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(compact);
  if (match && !SAFE_SCHEMES.has(match[1].toLowerCase())) return null;
  return trimmed;
}

function listGroup(type: string): "ul" | "ol" | null {
  if (type === "bulletListItem" || type === "checkListItem" || type === "toggleListItem") return "ul";
  if (type === "numberedListItem") return "ol";
  return null;
}

function headingLevel(props: Record<string, unknown>): number {
  const level = int(props.level) ?? 1;
  return Math.min(6, Math.max(1, level));
}

function pageMentionTitle(ctx: SerializeContext, m: Mention): string {
  return ctx.pageTitle(str(m.props.id));
}

function mentionName(ctx: SerializeContext, m: Mention): string {
  return ctx.personName(str(m.props.id));
}

// ---------------------------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------------------------

function escapeMdText(text: string): string {
  return text
    .replace(/[\\`*_[\]<~]/g, "\\$&")
    .replace(/\n/g, "\\\n");
}

/** Escapes constructs that would turn the start of a line into a block (heading, quote, list, rule). */
function escapeLineStarts(text: string): string {
  return text
    .split("\n")
    .map((line) =>
      line
        .replace(/^(#{1,6})(?=\s|$)/, "\\$1")
        .replace(/^>/, "\\>")
        .replace(/^([-+])(?=\s|$)/, "\\$1")
        .replace(/^(?=[-=]+\s*$)([-=])/, "\\$1")
        .replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2"),
    )
    .join("\n");
}

function encodeMdHref(href: string): string {
  return href.replace(/[\s()<>\\]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0"));
}

function codeSpan(text: string): string {
  const code = text.replace(/\n/g, " ");
  if (!code) return "";
  let longest = 0;
  for (const m of code.match(/`+/g) ?? []) longest = Math.max(longest, m.length);
  const fence = "`".repeat(longest === 0 ? 1 : longest + 1);
  const pad = /^`|`$/.test(code) || (/^ .* $/.test(code) && code.trim() !== "") ? " " : "";
  return fence + pad + code + pad + fence;
}

// Outermost first. Each mark wraps maximal consecutive runs that carry it, so mixed styles nest correctly.
const MD_MARKS = ["underline", "strike", "bold", "italic", "code"] as const;

function wrapMd(mark: (typeof MD_MARKS)[number], inner: string): string {
  const lead = /^\s*/.exec(inner)?.[0] ?? "";
  const trail = /\s*$/.exec(inner.slice(lead.length))?.[0] ?? "";
  const core = inner.slice(lead.length, inner.length - trail.length);
  if (!core) return inner;
  const open = mark === "underline" ? "<u>" : mark === "strike" ? "~~" : mark === "bold" ? "**" : "*";
  const close = mark === "underline" ? "</u>" : open;
  return lead + open + core + close + trail;
}

function runsToMd(runs: Run[], from = 0): string {
  if (from >= MD_MARKS.length) return runs.map((r) => escapeMdText(r.text)).join("");
  const mark = MD_MARKS[from];
  let out = "";
  let i = 0;
  while (i < runs.length) {
    const marked = Boolean(runs[i].styles[mark]);
    let j = i;
    while (j < runs.length && Boolean(runs[j].styles[mark]) === marked) j++;
    const group = runs.slice(i, j);
    if (!marked) out += runsToMd(group, from + 1);
    else if (mark === "code") out += codeSpan(group.map((r) => r.text).join(""));
    else out += wrapMd(mark, runsToMd(group, from + 1));
    i = j;
  }
  return out;
}

/**
 * Drops line breaks at the end of a block: Markdown has no break there, so the backslash
 * of one would show as text.
 */
function withoutTrailingBreaks(items: Inline[]): Inline[] {
  let end = items.length;
  while (end > 0) {
    const item = items[end - 1]!;
    if (item.type !== "text" || item.text.trim()) break;
    end -= 1;
  }
  const last = items[end - 1];
  const tail = (last?.type === "text" ? /\s*$/.exec(last.text)![0] : "") + plainText(items.slice(end));
  if (!tail.includes("\n")) return items;
  const kept = items.slice(0, end);
  if (last?.type === "text") kept[end - 1] = { ...last, text: last.text.trimEnd() };
  return kept;
}

function inlineToMd(content: unknown, ctx: SerializeContext): string {
  const items = withoutTrailingBreaks(inlineOf(content));
  let out = "";
  let i = 0;
  while (i < items.length) {
    const item = items[i];
    if (item.type === "text") {
      const runs: Run[] = [];
      while (i < items.length && items[i].type === "text") runs.push(items[i++] as Run);
      out += runsToMd(runs);
      continue;
    }
    i++;
    if (item.type === "link") {
      const text = runsToMd(item.content) || escapeMdText(item.href);
      const href = safeUrl(str(item.href));
      out += href ? `[${text}](${encodeMdHref(href)})` : text;
    } else if (item.type === "mention") {
      if (item.props.kind === "page") {
        const title = escapeMdText(pageMentionTitle(ctx, item));
        const href = ctx.pageHref(str(item.props.id));
        out += href ? `[${title}](${encodeMdHref(href)})` : title;
      } else {
        out += "@" + escapeMdText(mentionName(ctx, item));
      }
    }
  }
  return out;
}

function indentMd(text: string, width: number): string {
  const pad = " ".repeat(width);
  return text
    .split("\n")
    .map((line) => (line ? pad + line : line))
    .join("\n");
}

function sanitizeLanguage(language: unknown): string {
  return str(language).replace(/[^\w+#.-]/g, "");
}

function fencedCode(code: string, language: string): string {
  let longest = 0;
  for (const m of code.match(/`+/g) ?? []) longest = Math.max(longest, m.length);
  const fence = "`".repeat(Math.max(3, longest + 1));
  return fence + language + "\n" + (code ? code + "\n" : "") + fence;
}

function tableToMd(rows: Cell[][], ctx: SerializeContext): string {
  const width = Math.max(0, ...rows.map((r) => r.length));
  if (rows.length === 0 || width === 0) return "";
  const line = (row: Cell[]) => {
    const cells: string[] = [];
    for (let c = 0; c < width; c++) {
      const md = row[c] ? inlineToMd(row[c].inline, ctx) : "";
      cells.push(md.replace(/\\\n/g, "<br>").replace(/\|/g, "\\|"));
    }
    return "| " + cells.join(" | ") + " |";
  };
  const separator = "| " + Array.from({ length: width }, () => "---").join(" | ") + " |";
  return [line(rows[0]), separator, ...rows.slice(1).map(line)].join("\n");
}

type MdChunk = { text: string; group: "ul" | "ol" | "other"; blankBefore: boolean };

function blocksToMd(blocks: LBlock[], ctx: SerializeContext): string {
  const chunks: MdChunk[] = [];
  let gap = false;
  let counter = 0;
  const push = (text: string, group: MdChunk["group"]) => {
    if (!text) {
      gap = true;
      return;
    }
    chunks.push({ text, group, blankBefore: gap });
    gap = false;
  };
  for (const block of blocks) {
    const props = block.props ?? {};
    const children = block.children ?? [];
    if (block.type !== "numberedListItem") counter = 0;
    const group = listGroup(block.type);
    if (group) {
      let marker: string;
      if (block.type === "numberedListItem") {
        counter = counter === 0 ? (int(props.start) ?? 1) : counter + 1;
        marker = `${counter}. `;
      } else if (block.type === "checkListItem") {
        marker = props.checked ? "- [x] " : "- [ ] ";
      } else {
        marker = "- ";
      }
      const width = block.type === "numberedListItem" ? marker.length : 2;
      const body = escapeLineStarts(inlineToMd(block.content, ctx));
      const lines = body.split("\n");
      let text = (marker + lines[0]).trimEnd();
      if (block.type === "checkListItem" && !lines[0]) text = marker.trimEnd();
      if (lines.length > 1) text += "\n" + indentMd(lines.slice(1).join("\n"), width);
      if (children.length > 0) {
        const nested = blocksToMd(children, ctx);
        if (nested) {
          const firstIsList = listGroup(children[0].type) !== null;
          text += (firstIsList ? "\n" : "\n\n") + indentMd(nested, width);
        }
      }
      push(text, group);
      continue;
    }
    switch (block.type) {
      case "heading": {
        const body = inlineToMd(block.content, ctx).replace(/\\\n/g, " ");
        push(body ? "#".repeat(headingLevel(props)) + " " + body : "", "other");
        break;
      }
      case "quote": {
        const body = escapeLineStarts(inlineToMd(block.content, ctx));
        push(body ? body.split("\n").map((l) => (l ? "> " + l : ">")).join("\n") : "", "other");
        break;
      }
      case "codeBlock":
        push(fencedCode(plainText(block.content), sanitizeLanguage(props.language)), "other");
        break;
      case "table":
        push(tableToMd(tableRows(block.content), ctx), "other");
        break;
      case "divider":
        push("---", "other");
        break;
      case "image": {
        const url = ctx.imageSrc?.(str(props.url)) ?? safeUrl(str(props.url));
        const alt = str(props.caption) || str(props.name);
        const escapedAlt = escapeMdText(alt).replace(/\\\n/g, " ");
        push(url ? `![${escapedAlt}](${encodeMdHref(url)})` : escapedAlt, "other");
        break;
      }
      case "video":
      case "audio":
      case "file": {
        const url = safeUrl(str(props.url));
        const label = escapeMdText(str(props.name) || str(props.url)).replace(/\\\n/g, " ");
        push(url ? `[${label}](${encodeMdHref(url)})` : label, "other");
        break;
      }
      default:
        push(escapeLineStarts(inlineToMd(block.content, ctx)), "other");
    }
    if (children.length > 0) {
      const nested = blocksToMd(children, ctx);
      if (nested) push(nested, "other");
    }
  }
  let out = "";
  chunks.forEach((chunk, i) => {
    if (i > 0) {
      const prev = chunks[i - 1];
      const tight = chunk.group !== "other" && chunk.group === prev.group && !chunk.blankBefore;
      out += tight ? "\n" : "\n\n";
    }
    out += chunk.text;
  });
  return out;
}

export function blocksToMarkdown(blocks: Blocks, ctx: SerializeContext): string {
  const md = blocksToMd(blocks as unknown as LBlock[], ctx);
  return md ? md + "\n" : "";
}

// ---------------------------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------------------------

/** Escapes text for HTML element content and attribute values. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Fixed palette: BlockNote color names map to these values, nothing else ever reaches a style attribute.
const TEXT_COLORS: Record<string, string> = {
  gray: "#9b9a97",
  brown: "#64473a",
  red: "#e03e3e",
  orange: "#d9730d",
  yellow: "#dfab01",
  green: "#0f7b6c",
  blue: "#0b6e99",
  purple: "#6940a5",
  pink: "#ad1a72",
};
const BACKGROUND_COLORS: Record<string, string> = {
  gray: "#ebeced",
  brown: "#e9e5e3",
  red: "#fbe4e4",
  orange: "#f6e9d9",
  yellow: "#fbf3db",
  green: "#ddedea",
  blue: "#ddebf1",
  purple: "#eae4f2",
  pink: "#f4dfeb",
};
const ALIGNMENTS = new Set(["center", "right", "justify"]);

function colorStyle(textColor: unknown, backgroundColor: unknown): string {
  const parts: string[] = [];
  const text = typeof textColor === "string" && Object.prototype.hasOwnProperty.call(TEXT_COLORS, textColor) ? TEXT_COLORS[textColor] : "";
  const bg =
    typeof backgroundColor === "string" && Object.prototype.hasOwnProperty.call(BACKGROUND_COLORS, backgroundColor)
      ? BACKGROUND_COLORS[backgroundColor]
      : "";
  if (text) parts.push(`color:${text}`);
  if (bg) parts.push(`background-color:${bg}`);
  return parts.join(";");
}

/** The ` class="…" style="…"` attributes of a block element from its alignment and color props. */
function blockAttrs(props: Record<string, unknown>, ...classes: string[]): string {
  const all = classes.filter(Boolean);
  const align = str(props.textAlignment);
  if (ALIGNMENTS.has(align)) all.push("align-" + align);
  const style = colorStyle(props.textColor, props.backgroundColor);
  return (all.length ? ` class="${all.join(" ")}"` : "") + (style ? ` style="${style}"` : "");
}

function runToHtml(run: Run): string {
  let html = escapeHtml(run.text).replace(/\n/g, "<br>");
  if (run.styles.code) html = `<code>${html}</code>`;
  if (run.styles.underline) html = `<u>${html}</u>`;
  if (run.styles.strike) html = `<s>${html}</s>`;
  if (run.styles.italic) html = `<em>${html}</em>`;
  if (run.styles.bold) html = `<strong>${html}</strong>`;
  const style = colorStyle(run.styles.textColor, run.styles.backgroundColor);
  if (style) html = `<span style="${style}">${html}</span>`;
  return html;
}

function inlineToHtml(content: unknown, ctx: SerializeContext): string {
  return inlineOf(content)
    .map((item) => {
      if (item.type === "text") return runToHtml(item);
      if (item.type === "link") {
        const inner = item.content.map(runToHtml).join("") || escapeHtml(str(item.href));
        const href = safeUrl(str(item.href));
        return href ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer">${inner}</a>` : inner;
      }
      if (item.type === "mention") {
        if (item.props.kind === "page") {
          const title = escapeHtml(pageMentionTitle(ctx, item));
          const raw = ctx.pageHref(str(item.props.id));
          const href = raw === null ? null : safeUrl(raw);
          return href ? `<a class="mention" href="${escapeHtml(href)}">${title}</a>` : `<span class="mention">${title}</span>`;
        }
        return `<span class="mention">@${escapeHtml(mentionName(ctx, item))}</span>`;
      }
      return "";
    })
    .join("");
}

function tableToHtml(content: unknown, ctx: SerializeContext): string {
  const rows = tableRows(content);
  if (rows.length === 0) return "";
  const headerRows = Math.min(rows.length, Math.max(0, int((content as { headerRows?: unknown }).headerRows) ?? 0));
  const rowHtml = (row: Cell[], tag: "th" | "td") =>
    "<tr>" +
    row
      .map((cell) => {
        const colspan = int(cell.props.colspan);
        const rowspan = int(cell.props.rowspan);
        const span =
          (colspan && colspan > 1 ? ` colspan="${colspan}"` : "") + (rowspan && rowspan > 1 ? ` rowspan="${rowspan}"` : "");
        return `<${tag}${span}${blockAttrs(cell.props)}>${inlineToHtml(cell.inline, ctx)}</${tag}>`;
      })
      .join("") +
    "</tr>";
  const head = rows.slice(0, headerRows).map((r) => rowHtml(r, "th")).join("");
  const body = rows.slice(headerRows).map((r) => rowHtml(r, "td")).join("");
  return `<table>${head ? `<thead>${head}</thead>` : ""}${body ? `<tbody>${body}</tbody>` : ""}</table>`;
}

function mediaToHtml(block: LBlock, ctx: SerializeContext): string {
  const props = block.props ?? {};
  const url = (block.type === "image" ? ctx.imageSrc?.(str(props.url)) : null) ?? safeUrl(str(props.url));
  const name = str(props.name);
  const caption = str(props.caption);
  const src = url ? ` src="${escapeHtml(url)}"` : "";
  let media: string;
  switch (block.type) {
    case "image":
      media = `<img${src} alt="${escapeHtml(caption || name)}">`;
      break;
    case "video":
      media = `<video${src} controls></video>`;
      break;
    case "audio":
      media = `<audio${src} controls></audio>`;
      break;
    default: {
      const label = escapeHtml(name || str(props.url));
      media = url ? `<a href="${escapeHtml(url)}" rel="noopener noreferrer">${label}</a>` : label;
    }
  }
  if (block.type === "file") return `<p${blockAttrs(props, "file")}>${media}</p>`;
  return `<figure>${media}${caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ""}</figure>`;
}

function listToHtml(group: "ul" | "ol", items: LBlock[], ctx: SerializeContext): string {
  let open = `<${group}>`;
  if (group === "ol") {
    const start = int((items[0].props ?? {}).start);
    if (start !== undefined && start !== 1) open = `<ol start="${start}">`;
  }
  const lis = items.map((item) => {
    const props = item.props ?? {};
    const check = item.type === "checkListItem";
    const prefix = check ? `<input type="checkbox" disabled${props.checked ? " checked" : ""}> ` : "";
    const nested = (item.children ?? []).length > 0 ? blocksToHtmlInner(item.children ?? [], ctx) : "";
    return `<li${blockAttrs(props, check ? "check" : "")}>${prefix}${inlineToHtml(item.content, ctx)}${nested}</li>`;
  });
  return open + lis.join("") + `</${group}>`;
}

function childrenToHtml(block: LBlock, ctx: SerializeContext): string {
  const children = block.children ?? [];
  return children.length > 0 ? `<div class="children">${blocksToHtmlInner(children, ctx)}</div>` : "";
}

function blockToHtml(block: LBlock, ctx: SerializeContext): string {
  const props = block.props ?? {};
  switch (block.type) {
    case "heading": {
      const level = headingLevel(props);
      return `<h${level}${blockAttrs(props)}>${inlineToHtml(block.content, ctx)}</h${level}>${childrenToHtml(block, ctx)}`;
    }
    case "quote":
      return `<blockquote${blockAttrs(props)}><p>${inlineToHtml(block.content, ctx)}</p>${childrenToHtml(block, ctx)}</blockquote>`;
    case "codeBlock": {
      const language = sanitizeLanguage(props.language);
      const cls = language && language !== "text" ? ` class="language-${escapeHtml(language)}"` : "";
      return `<pre><code${cls}>${escapeHtml(plainText(block.content))}</code></pre>${childrenToHtml(block, ctx)}`;
    }
    case "table":
      return tableToHtml(block.content, ctx) + childrenToHtml(block, ctx);
    case "divider":
      return "<hr>" + childrenToHtml(block, ctx);
    case "image":
    case "video":
    case "audio":
    case "file":
      return mediaToHtml(block, ctx) + childrenToHtml(block, ctx);
    default: {
      const inner = inlineToHtml(block.content, ctx);
      return `<p${blockAttrs(props)}>${inner || "<br>"}</p>${childrenToHtml(block, ctx)}`;
    }
  }
}

function blocksToHtmlInner(blocks: LBlock[], ctx: SerializeContext): string {
  let out = "";
  let i = 0;
  while (i < blocks.length) {
    const group = listGroup(blocks[i].type);
    if (group) {
      let j = i;
      while (j < blocks.length && listGroup(blocks[j].type) === group) j++;
      out += listToHtml(group, blocks.slice(i, j), ctx);
      i = j;
    } else {
      out += blockToHtml(blocks[i], ctx);
      i++;
    }
  }
  return out;
}

/** Body HTML fragment. */
export function blocksToHtml(blocks: Blocks, ctx: SerializeContext): string {
  return blocksToHtmlInner(blocks as unknown as LBlock[], ctx);
}

const DOCUMENT_CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; padding: 48px 24px 96px; background: #fff; color: #37352f;
  font: 16px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif; }
main, body > article { max-width: 760px; margin: 0 auto; }
body > h1:first-child, main > h1:first-child { font-size: 2.4em; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 1.6em 0 0.4em; font-weight: 700; }
h1 { font-size: 1.9em; } h2 { font-size: 1.5em; } h3 { font-size: 1.25em; } h4, h5, h6 { font-size: 1.05em; }
p { margin: 0.4em 0; }
ul, ol { margin: 0.3em 0; padding-left: 1.6em; }
li { margin: 0.15em 0; }
li.check { list-style: none; margin-left: -1.4em; }
li.check input { margin-right: 0.5em; }
blockquote { margin: 0.6em 0; padding: 0.1em 0 0.1em 1em; border-left: 3px solid #37352f; }
pre { margin: 0.8em 0; padding: 14px 16px; background: #f7f6f3; border-radius: 4px; overflow-x: auto;
  font: 13.5px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
code { padding: 0.15em 0.35em; background: rgba(135, 131, 120, 0.15); border-radius: 3px; color: #eb5757;
  font: 0.85em ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
pre code { padding: 0; background: none; color: inherit; font-size: inherit; }
table { border-collapse: collapse; margin: 0.8em 0; max-width: 100%; }
th, td { border: 1px solid #e3e2e0; padding: 6px 10px; text-align: left; vertical-align: top; }
th { background: #f7f6f3; font-weight: 600; }
hr { border: none; border-top: 1px solid #e3e2e0; margin: 1.2em 0; }
img, video { max-width: 100%; }
figure { margin: 0.8em 0; }
figcaption { color: #787774; font-size: 0.85em; margin-top: 0.3em; }
a { color: inherit; text-decoration: underline; text-decoration-color: rgba(55, 53, 47, 0.4); }
.mention { padding: 0 0.2em; border-radius: 3px; background: rgba(135, 131, 120, 0.15); text-decoration: none; }
.children { margin-left: 1.6em; }
.align-center { text-align: center; } .align-right { text-align: right; } .align-justify { text-align: justify; }
.page-break { break-before: page; }
@media print {
  body { padding: 0; }
  pre, blockquote, table, figure { break-inside: avoid; }
  h1, h2, h3 { break-after: avoid; }
  a { text-decoration: none; }
}
`;

/** A complete standalone HTML document. `body` is inserted as is. */
export function htmlDocument(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${DOCUMENT_CSS}</style>
</head>
<body>
${body}
</body>
</html>
`;
}
