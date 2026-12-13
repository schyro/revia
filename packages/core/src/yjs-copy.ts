import * as Y from "yjs";

/** Copies one value, recreating nested shared types as new Yjs items instead of plain JSON. */
function copyValue(value: unknown): unknown {
  if (value instanceof Y.Map) {
    const map = new Y.Map<unknown>();
    copyMapInto(value as Y.Map<unknown>, map);
    return map;
  }
  if (value instanceof Y.Array) {
    const array = new Y.Array<unknown>();
    array.push((value as Y.Array<unknown>).toArray().map(copyValue));
    return array;
  }
  if (value instanceof Y.AbstractType) return value.clone();
  return value;
}

/**
 * Copies `source` into `target` field by field. Nested maps and arrays become new shared
 * types (never plain objects, which would break code that reads them as `Y.Map`), and
 * unknown fields are kept. Both maps must already be integrated into a doc or be filled
 * before integration; call it inside the target doc's transaction.
 */
export function copyMapInto(source: Y.Map<unknown>, target: Y.Map<unknown>): void {
  for (const [key, value] of source.entries()) target.set(key, copyValue(value));
}
