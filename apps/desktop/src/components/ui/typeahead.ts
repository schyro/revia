import { foldText } from "@revia/core";

/** Typing pauses longer than this start a new prefix. */
const RESET_MS = 500;

/** The letters typed so far in a menu or tree, and when the last one came (ms). */
export type Typeahead = { text: string; at: number };

/** Whether `key` continues or starts a typed prefix. A space counts only inside a prefix. */
export function isTypeaheadKey(state: Typeahead, key: string, now = Date.now()): boolean {
  if (key.length !== 1) return false;
  return key !== " " || (state.text !== "" && now - state.at <= RESET_MS);
}

/**
 * Adds `key` to the typed prefix and returns the index of the next label that starts with it,
 * wrapping around from `current`, or -1. Case and accents do not matter, so "i" finds "İçe aktar".
 */
export function typeaheadMatch(state: Typeahead, key: string, labels: readonly string[], current: number, now = Date.now()): number {
  if (now - state.at > RESET_MS) state.text = "";
  state.at = now;
  state.text += foldText(key);
  // A repeated single letter cycles through the rows; a longer prefix may keep the current row.
  const repeated = [...state.text].every((c) => c === state.text[0]);
  const prefix = repeated ? state.text[0]! : state.text;
  const start = repeated ? current + 1 : Math.max(current, 0);
  for (let step = 0; step < labels.length; step++) {
    const index = (start + step) % labels.length;
    if (foldText(labels[index]!.trim()).startsWith(prefix)) return index;
  }
  return -1;
}
