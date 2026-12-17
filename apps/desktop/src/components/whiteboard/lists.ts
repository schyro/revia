/** List formatting for whiteboard text. A list is plain text: every item line carries a prefix. */

export type ListKind = "bullet" | "number" | "check";

export const BULLET = "• ";
export const CHECK_OPEN = "☐ ";
export const CHECK_DONE = "☑ ";

const NUMBER_PREFIX = /^\d+\. /;

/** The kind of list prefix a line starts with, or null. */
export function lineKind(line: string): ListKind | null {
  if (line.startsWith(BULLET)) return "bullet";
  if (NUMBER_PREFIX.test(line)) return "number";
  if (line.startsWith(CHECK_OPEN) || line.startsWith(CHECK_DONE)) return "check";
  return null;
}

/** Length of the list prefix at the start of a line (0 when it has none). */
export function prefixLength(line: string): number {
  const kind = lineKind(line);
  if (kind === "number") return NUMBER_PREFIX.exec(line)?.[0].length ?? 0;
  return kind ? 2 : 0;
}

/** The kind when every non-empty line has that kind's prefix, otherwise null. */
export function listKind(text: string): ListKind | null {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  const first = lines[0];
  if (first === undefined) return null;
  const kind = lineKind(first);
  if (!kind) return null;
  return lines.every((line) => lineKind(line) === kind) ? kind : null;
}

/** Makes the numbers of every run of consecutive numbered lines sequential, starting at 1. */
export function renumber(text: string): string {
  let count = 0;
  return text
    .split("\n")
    .map((line) => {
      const match = NUMBER_PREFIX.exec(line);
      if (!match) {
        count = 0;
        return line;
      }
      count += 1;
      return `${count}. ${line.slice(match[0].length)}`;
    })
    .join("\n");
}

/** Gives every non-empty line the prefix of `kind` (nothing checked), or removes prefixes with null. */
export function setList(text: string, kind: ListKind | null): string {
  let count = 0;
  const lines = text.split("\n").map((line) => {
    if (line.trim() === "") return line;
    const body = line.slice(prefixLength(line));
    if (kind === null) return body;
    if (kind === "bullet") return BULLET + body;
    if (kind === "check") return CHECK_OPEN + body;
    count += 1;
    return `${count}. ${body}`;
  });
  return lines.join("\n");
}

/** The prefix a new item after `line` gets (the next number, or an unchecked box). */
export function nextPrefix(line: string): string {
  const kind = lineKind(line);
  if (kind === "bullet") return BULLET;
  if (kind === "check") return CHECK_OPEN;
  if (kind === "number") return `${Number.parseInt(line, 10) + 1}. `;
  return "";
}

/** Flips the checkbox on a line of the text; other lines are left alone. */
export function toggleCheck(text: string, lineIndex: number): string {
  const lines = text.split("\n");
  const line = lines[lineIndex];
  if (line === undefined) return text;
  if (line.startsWith(CHECK_OPEN)) lines[lineIndex] = CHECK_DONE + line.slice(CHECK_OPEN.length);
  else if (line.startsWith(CHECK_DONE)) lines[lineIndex] = CHECK_OPEN + line.slice(CHECK_DONE.length);
  else return text;
  return lines.join("\n");
}
