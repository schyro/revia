import * as Y from "yjs";

/**
 * A mention inline node in a page's BlockNote content. Person mentions carry the
 * GitHub user id, page mentions the page id. `mentionId`, `by` (author user id) and
 * `at` (ms) identify one mention instance for the inbox; older nodes may lack them.
 */
export type PageMention = {
  kind: "person" | "page";
  id: string;
  mentionId?: string;
  by?: string;
  at?: number;
};

/** BlockNote inline content type (and Y.XmlElement node name) of mentions. */
export const MENTION_NODE = "mention";

/**
 * Plain text and mentions of a page doc's `content` fragment. Blocks are separated
 * by newlines; formatting marks are dropped. The walk does not assume BlockNote's
 * exact nesting, so unknown block types still contribute their text.
 */
export function extractPageText(fragment: Y.XmlFragment): { text: string; mentions: PageMention[] } {
  const lines: string[] = [];
  const mentions: PageMention[] = [];
  let line = "";

  const flush = () => {
    const trimmed = line.trim();
    if (trimmed) lines.push(trimmed);
    line = "";
  };

  const visit = (node: Y.XmlElement | Y.XmlText | Y.XmlHook) => {
    if (node instanceof Y.XmlText) {
      for (const op of node.toDelta() as { insert: unknown }[]) {
        if (typeof op.insert === "string") line += op.insert;
      }
      return;
    }
    if (!(node instanceof Y.XmlElement)) return;
    if (node.nodeName === MENTION_NODE) {
      const mention = readMention(node.getAttributes());
      if (mention) mentions.push(mention);
      // Keep words on both sides of the mention apart.
      line += " ";
      return;
    }
    flush();
    for (const child of node.toArray()) visit(child);
    flush();
  };

  for (const child of fragment.toArray()) visit(child);
  flush();
  return { text: lines.join("\n"), mentions };
}

function readMention(attrs: Record<string, unknown>): PageMention | null {
  const kind = attrs.kind;
  const id = attrs.id;
  if ((kind !== "person" && kind !== "page") || typeof id !== "string" || !id) return null;
  const mention: PageMention = { kind, id };
  if (typeof attrs.mentionId === "string" && attrs.mentionId) mention.mentionId = attrs.mentionId;
  if (typeof attrs.by === "string" && attrs.by) mention.by = attrs.by;
  const at = typeof attrs.at === "number" ? attrs.at : typeof attrs.at === "string" ? Number(attrs.at) : NaN;
  if (Number.isFinite(at)) mention.at = at;
  return mention;
}

// ---------------------------------------------------------------------------
// Folding and matching

const turkishI: Record<string, string> = { İ: "i", I: "i", ı: "i" };

/**
 * Case- and diacritic-folds text for search, one UTF-16 unit in, one out, so indexes
 * into the folded text are valid in the original. Maps Turkish İ/I/ı to i, which
 * neither `toLowerCase()` (locale-independent) nor SQLite's unicode61 does.
 */
export function foldText(text: string): string {
  let out = "";
  for (const c of text) {
    if (c.length !== 1) {
      out += c;
      continue;
    }
    const mapped = turkishI[c];
    if (mapped) {
      out += mapped;
      continue;
    }
    const base = c.normalize("NFD")[0] ?? c;
    const lower = base.toLowerCase();
    out += lower.length === 1 ? lower : c;
  }
  return out;
}

/** Folded search words of a query. Punctuation separates words, as in SQLite's unicode61. */
export function searchTokens(query: string): string[] {
  return foldText(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 0);
}

/**
 * Scores a title against folded query tokens: 0 when a token is missing, higher for
 * a match at the start of the title or of a word. Empty tokens match everything with 1.
 */
export function titleScore(title: string, tokens: readonly string[]): number {
  if (tokens.length === 0) return 1;
  const folded = foldText(title);
  let score = 0;
  for (const token of tokens) {
    const index = folded.indexOf(token);
    if (index < 0) return 0;
    if (index === 0) score += 3;
    else if (!/[\p{L}\p{N}]/u.test(folded[index - 1] ?? "")) score += 2;
    else score += 1;
  }
  return score;
}

export type Snippet = { text: string; highlights: [start: number, end: number][] };

/**
 * A window of `body` around the first match of any token, with the matched ranges
 * (relative to the returned text) for highlighting. Without a match it returns the
 * start of the body.
 */
export function makeSnippet(body: string, tokens: readonly string[], radius = 60): Snippet {
  const folded = foldText(body);
  let first = -1;
  for (const token of tokens) {
    const index = folded.indexOf(token);
    if (index >= 0 && (first < 0 || index < first)) first = index;
  }
  let start = first < 0 ? 0 : Math.max(0, first - radius);
  let end = Math.min(body.length, (first < 0 ? 0 : first) + radius * 2);
  // Do not cut words in half.
  while (start > 0 && /\S/.test(body[start - 1] ?? "")) start -= 1;
  while (end < body.length && /\S/.test(body[end] ?? "")) end += 1;

  const window = folded.slice(start, end);
  const ranges: [number, number][] = [];
  for (const token of tokens) {
    let from = 0;
    for (;;) {
      const index = window.indexOf(token, from);
      if (index < 0) break;
      ranges.push([index, index + token.length]);
      from = index + token.length;
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }

  const prefix = start > 0 ? "…" : "";
  const suffix = end < body.length ? "…" : "";
  const text = prefix + body.slice(start, end).replace(/\n/g, " ") + suffix;
  return { text, highlights: merged.map(([a, b]) => [a + prefix.length, b + prefix.length]) };
}
