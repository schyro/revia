import { invoke } from "@tauri-apps/api/core";

/** Loads all stored Yjs updates of a doc, in insertion order. */
export async function storeLoad(doc: string): Promise<Uint8Array[]> {
  const buffer = await invoke<ArrayBuffer>("store_load", { doc });
  return unframe(new Uint8Array(buffer));
}

/** Appends one update and returns the doc's update count afterwards. */
export function storeAppend(doc: string, update: Uint8Array): Promise<number> {
  return invoke<number>("store_append", update, { headers: { "x-doc": doc } });
}

/** Replaces all updates of a doc with a single full state. */
export function storeReplace(doc: string, state: Uint8Array): Promise<void> {
  return invoke<void>("store_replace", state, { headers: { "x-doc": doc } });
}

/** Parses repeated [u32 little-endian length][bytes] frames. */
function unframe(bytes: Uint8Array): Uint8Array[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Uint8Array[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const length = view.getUint32(offset, true);
    offset += 4;
    out.push(bytes.subarray(offset, offset + length));
    offset += length;
  }
  return out;
}
