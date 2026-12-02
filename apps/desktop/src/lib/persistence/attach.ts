import { isTauri } from "@tauri-apps/api/core";
import * as Y from "yjs";
import { storeAppend, storeLoad, storeReplace } from "./local-store";

/** Transaction origin for updates loaded from disk; these are not written back. */
export const persistenceOrigin = Symbol("revia-local-persistence");

const COMPACT_THRESHOLD = 200;

let warned = false;

/** Loads stored updates into `doc` and persists every later update to SQLite. */
export async function attachLocalPersistence(
  doc: Y.Doc,
  name: string,
): Promise<{ destroy(): void }> {
  if (!isTauri()) {
    if (!warned) {
      warned = true;
      console.warn("Local persistence is disabled: not running inside Tauri.");
    }
    return { destroy() {} };
  }

  const updates = await storeLoad(name);
  doc.transact(() => {
    for (const update of updates) Y.applyUpdate(doc, update);
  }, persistenceOrigin);

  // Serialize writes so updates reach SQLite in the order they happened.
  let queue: Promise<void> = Promise.resolve();
  const onUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === persistenceOrigin) return;
    queue = queue
      .then(async () => {
        const count = await storeAppend(name, update);
        if (count > COMPACT_THRESHOLD) {
          await storeReplace(name, Y.encodeStateAsUpdate(doc));
        }
      })
      .catch((error) => console.error("Local persistence write failed", error));
  };
  doc.on("update", onUpdate);

  return { destroy: () => doc.off("update", onUpdate) };
}
