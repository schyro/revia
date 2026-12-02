import * as Y from "yjs";
import { readPages, trashedTreeIds } from "@revia/core";
import { acquireDoc } from "./docs";
import { LOCAL_WORKSPACE } from "./workspace";

/** Number of pages that are neither archived nor in the Trash in the local (pre-sign-in) workspace. */
export async function countLocalPages(): Promise<number> {
  const local = acquireDoc(LOCAL_WORKSPACE, { sync: false });
  try {
    await local.ready;
    const pages = readPages(local.doc);
    const hidden = trashedTreeIds(pages);
    return pages.filter((p) => !p.archived && !hidden.has(p.id)).length;
  } finally {
    local.release();
  }
}

/**
 * Moves the local workspace's page tree into a teamspace workspace doc. Entries
 * are copied as new Yjs items (not by applying the local doc's history), so later
 * deletions in the local doc can never delete them from the teamspace. Page and
 * database docs keep their names; background sync uploads them afterwards. The
 * local workspace is emptied so the notes are not offered again.
 */
export async function moveLocalNotes(target: Y.Doc): Promise<number> {
  const local = acquireDoc(LOCAL_WORKSPACE, { sync: false });
  try {
    await local.ready;
    const source = local.doc.getMap<Y.Map<unknown>>("pages");
    const destination = target.getMap<Y.Map<unknown>>("pages");
    const entries = [...source.entries()];

    target.transact(() => {
      for (const [id, page] of entries) {
        if (destination.has(id)) continue;
        const copy = new Y.Map<unknown>();
        destination.set(id, copy);
        for (const [key, value] of Object.entries(page.toJSON())) copy.set(key, value);
      }
    });
    local.doc.transact(() => {
      for (const [id] of entries) source.delete(id);
    });
    return entries.length;
  } finally {
    local.release();
  }
}
