import * as Y from "yjs";
import { docName, hasContent, readPages, trashedTreeIds } from "@revia/core";
import { acquireDoc } from "./docs";
import { readLocalImage } from "./local-images";
import { compactLocal } from "./persistence/attach";
import type { Teamspace } from "./session";
import { assetTarget, saveTeamImage } from "./team-images";
import { translate } from "./i18n";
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

/** Stage all uploads before rewriting any image or moving any page. */
async function transferImages(ids: string[], space: Teamspace) {
  const target = assetTarget(space);
  const uploaded = new Map<string, { url: string; name: string }>();
  const changes = new Map<Y.Doc, { node: Y.XmlElement; from: string }[]>();
  const held: ReturnType<typeof acquireDoc>[] = [];
  try {
    for (const id of ids) {
      const page = acquireDoc(docName.page(id), { sync: false });
      held.push(page);
      await page.ready;
      const nodes = page.doc.getXmlFragment("content").createTreeWalker(() => true);
      for (const node of nodes) {
        if (!(node instanceof Y.XmlElement) || node.nodeName !== "image") continue;
        const from = node.getAttribute("url");
        if (typeof from !== "string" || !from.startsWith("revia-local-image:")) continue;
        if (!uploaded.has(from)) {
          const file = await readLocalImage(from);
          if (!file || !target) throw new Error(translate("workspace.moveNotes.imageFailed"));
          uploaded.set(from, await saveTeamImage(target, file, false));
        }
        const edits = changes.get(page.doc) ?? [];
        edits.push({ node, from });
        changes.set(page.doc, edits);
      }
      if (!changes.has(page.doc)) held.pop()!.release(true);
    }
    for (const [doc, edits] of changes) {
      doc.transact(() => {
        for (const { node, from } of edits) {
          const image = uploaded.get(from)!;
          node.setAttribute("url", image.url);
          node.setAttribute("name", image.name);
        }
      });
    }
    await Promise.all([...changes.keys()].map(compactLocal));
  } finally {
    for (const page of held) page.release(true);
  }
}

/**
 * Moves the local workspace's page tree into a teamspace workspace doc. Entries
 * are copied as new Yjs items (not by applying the local doc's history), so later
 * deletions in the local doc can never delete them from the teamspace. Page and
 * database docs keep their names; background sync uploads them afterwards. The
 * local workspace is emptied so the notes are not offered again.
 */
export async function moveLocalNotes(target: Y.Doc, space: Teamspace): Promise<number> {
  const local = acquireDoc(LOCAL_WORKSPACE, { sync: false });
  try {
    await local.ready;
    const source = local.doc.getMap<Y.Map<unknown>>("pages");
    const destination = target.getMap<Y.Map<unknown>>("pages");
    const entries = [...source.entries()].filter(([id]) => !destination.has(id));
    const ids = new Set(entries.map(([id]) => id));
    await transferImages(readPages(local.doc).filter((p) => ids.has(p.id) && hasContent(p)).map((p) => p.id), space);

    target.transact(() => {
      for (const [id, page] of entries) {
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
