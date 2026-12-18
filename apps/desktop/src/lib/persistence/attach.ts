import { isTauri } from "@tauri-apps/api/core";
import * as Y from "yjs";
import { translate } from "../i18n";
import { showError } from "../toast";
import { storeAppend, storeLoad, storeReplace } from "./local-store";

/** Transaction origin for updates loaded from disk; these are not written back. */
export const persistenceOrigin = Symbol("revia-local-persistence");

const COMPACT_THRESHOLD = 200;

let warned = false;

/** Per persisted doc: queues a compaction behind its pending writes. */
const compactors = new WeakMap<Y.Doc, () => Promise<void>>();

/**
 * Rewrites a doc's stored updates as one state after every pending write, so content
 * deleted from the doc also leaves the disk. Resolves at once when the doc is not persisted.
 */
export function compactLocal(doc: Y.Doc): Promise<void> {
  return compactors.get(doc)?.() ?? Promise.resolve();
}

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
      .catch((error) => {
        console.error("Local persistence write failed", error);
        showError(translate("toast.saveFailed"));
      });
  };
  doc.on("update", onUpdate);
  compactors.set(doc, () => {
    queue = queue
      .then(() => storeReplace(name, Y.encodeStateAsUpdate(doc)))
      .catch((error) => console.error("Local persistence compaction failed", error));
    return queue;
  });

  return {
    destroy: () => {
      doc.off("update", onUpdate);
      compactors.delete(doc);
    },
  };
}
