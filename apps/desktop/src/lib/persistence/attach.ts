import { isTauri } from "@tauri-apps/api/core";
import * as Y from "yjs";
import { translate } from "../i18n";
import { showError } from "../toast";
import { storeAppend, storeLoad, storeReplace } from "./local-store";
import { usePersistenceStatus } from "./status";
import { createWriteQueue, flushQueues, type WriteQueue } from "./write-queue";

/** Transaction origin for updates loaded from disk; these are not written back. */
export const persistenceOrigin = Symbol("revia-local-persistence");

const COMPACT_THRESHOLD = 200;

let warned = false;

/** Per persisted doc: queues a compaction behind its pending writes. */
const compactors = new WeakMap<Y.Doc, () => Promise<void>>();

/**
 * Write queues that may still hold pending writes: those of attached docs, and of
 * detached docs until their last write has landed.
 */
const queues = new Set<WriteQueue>();

/**
 * Rewrites a doc's stored updates as one state after every pending write, so content
 * deleted from the doc also leaves the disk. Resolves at once when the doc is not persisted,
 * and after the first attempt otherwise: a failed compaction keeps retrying in the background.
 */
export function compactLocal(doc: Y.Doc): Promise<void> {
  return compactors.get(doc)?.() ?? Promise.resolve();
}

/**
 * Waits until every pending local write has reached the store, at most `timeoutMs`.
 * Writes waiting to retry after a failure are tried again at once. Call before the app
 * exits. Resolves false when writes were still pending at the timeout.
 */
export function flushLocal(timeoutMs: number): Promise<boolean> {
  return flushQueues(queues, timeoutMs);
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

  // Serialize writes so updates reach SQLite in the order they happened. A failed write
  // is retried with backoff; the save badge shows the failure until a write succeeds.
  const status = usePersistenceStatus.getState();
  const queue = createWriteQueue({
    onError: (error, failures) => {
      if (failures === 1) {
        console.error(`Local persistence write failed for ${name}; retrying`, error);
        showError(translate("toast.saveFailed"));
      }
      status.markFailing(name);
    },
    onRecover: () => status.markHealthy(name),
  });
  queues.add(queue);
  // One compaction at a time: a backlog of appends past the threshold queues a single rewrite.
  let compactionQueued = false;
  const onUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === persistenceOrigin) return;
    queue.push(async () => {
      const count = await storeAppend(name, update);
      if (count > COMPACT_THRESHOLD && !compactionQueued) {
        // Its own write: retrying a failed compaction must not append the update again.
        compactionQueued = true;
        queue.push(() => {
          compactionQueued = false;
          return storeReplace(name, Y.encodeStateAsUpdate(doc));
        });
      }
    });
  };
  doc.on("update", onUpdate);
  compactors.set(doc, () => queue.push(() => storeReplace(name, Y.encodeStateAsUpdate(doc))).attempted);

  return {
    destroy: () => {
      doc.off("update", onUpdate);
      compactors.delete(doc);
      // Keep the queue flushable until its last write has landed.
      void queue.idle().then(() => queues.delete(queue));
    },
  };
}
