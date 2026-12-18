/** Match finding for find in page. Pure, so it can be tested without an editor. */

export type TextRange = { from: number; to: number };

/**
 * Lowercases one UTF-16 unit at a time so that offsets into the result are offsets into
 * the original. `toLowerCase` on a whole string turns "İ" into two units.
 */
function fold(text: string): string {
  let folded = "";
  for (let i = 0; i < text.length; i++) {
    const lower = text[i]!.toLowerCase()[0]!;
    // Greek has a second lowercase sigma for the end of a word.
    folded += lower === "ς" ? "σ" : lower;
  }
  return folded;
}

/** Case-insensitive, non-overlapping occurrences of `query` in `text`. */
export function findInText(text: string, query: string): TextRange[] {
  if (!query) return [];
  const haystack = fold(text);
  const needle = fold(query);
  const found: TextRange[] = [];
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) {
    found.push({ from: at, to: at + needle.length });
  }
  return found;
}

/** The parts of a ProseMirror node the search reads. */
type SearchNode = {
  isTextblock: boolean;
  isText: boolean;
  text?: string;
  nodeSize: number;
  forEach(callback: (child: SearchNode, offset: number) => void): void;
};

type SearchDoc = { descendants(callback: (node: SearchNode, pos: number) => boolean): void };

/**
 * Matches as document positions. Each text block is searched as one string, so a match may
 * span bold or link boundaries. Inline nodes without text (mentions, hard breaks) keep
 * their size as placeholders, which also keeps a match from jumping over them.
 */
export function findInDoc(doc: SearchDoc, query: string): TextRange[] {
  const found: TextRange[] = [];
  if (!query) return found;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let text = "";
    node.forEach((child) => {
      text += child.isText ? child.text! : "\uFFFC".repeat(child.nodeSize);
    });
    // +1 steps over the block's opening token.
    for (const { from, to } of findInText(text, query)) found.push({ from: pos + 1 + from, to: pos + 1 + to });
    return false;
  });
  return found;
}

/** Index of the first match starting at or after `pos`, wrapping to the first; -1 without matches. */
export function matchAtOrAfter(matches: TextRange[], pos: number): number {
  if (matches.length === 0) return -1;
  const index = matches.findIndex((match) => match.from >= pos);
  return index === -1 ? 0 : index;
}
