import { readPages } from "@revia/core";
import { acquireDoc, syncTarget, waitForSync } from "../docs";
import { readLocalImage, saveLocalImage } from "../local-images";
import { readTeamImage, saveTeamImage } from "../team-images";
import { memberAvatar, type Member } from "../members";
import { currentUserId } from "../session";
import { undoableTree } from "../undo";
import { workspaceDoc } from "../workspace";
import { buildExport, type ExportFormat } from "./export";
import { planImport, runImport, type ImportFile } from "./import";
import { printHtml } from "./print";
import { saveExport } from "./save";

/** How long to wait for an unsynced doc before exporting what is available locally. */
const SYNC_WAIT_MS = 4000;

async function openDoc(name: string) {
  const { ready, handle, doc, release } = acquireDoc(name);
  try {
    await ready;
    const provider = handle().provider;
    if (provider) await waitForSync(provider, SYNC_WAIT_MS);
  } catch (error) {
    release();
    throw error;
  }
  return { doc, release };
}

/** Exports a page and saves (or, for PDF, prints) it. Resolves false when the user cancelled saving. */
export async function exportPage(
  pageId: string,
  opts: { format: ExportFormat; includeSubpages: boolean; members: Member[] },
): Promise<boolean> {
  const team = syncTarget();
  const file = await buildExport(
    {
      pages: readPages(workspaceDoc),
      openDoc,
      personName: (id) => {
        const { login } = memberAvatar(opts.members, id);
        return login === "unknown" ? id : login;
      },
      // Device images live in IndexedDB; teamspace images come from the cache or the relay.
      readImage: (url) => (url.startsWith("revia-local-image:") ? readLocalImage(url) : team ? readTeamImage(team, url) : Promise.resolve(undefined)),
    },
    pageId,
    opts,
  );
  if (opts.format === "pdf") {
    await printHtml(new TextDecoder().decode(file.data));
    return true;
  }
  return saveExport(file);
}

/** Reads picked browser files into import files. */
export async function readPickedFiles(list: FileList | readonly File[]): Promise<ImportFile[]> {
  return Promise.all([...list].map(async (file) => ({ name: file.name, data: new Uint8Array(await file.arrayBuffer()) })));
}

/**
 * Imports files below `parentId` (null = top level) in the page tree's undo history.
 * Returns the ids of the new top pages. Throws `ImportError` for unusable files.
 */
export async function importFiles(files: ImportFile[], parentId: string | null): Promise<string[]> {
  const plans = planImport(files);
  const team = syncTarget();
  return runImport(plans, {
    // Packaged images go to the active workspace: IndexedDB on this device, or the teamspace's relay.
    saveImage: team ? (file) => saveTeamImage(team, file) : async (file) => ({ url: await saveLocalImage(file) }),
    workspace: workspaceDoc,
    parentId,
    createdBy: currentUserId(),
    // A new doc has nothing to sync; filling it needs only local state.
    openDoc: async (name) => {
      const { ready, doc, release } = acquireDoc(name);
      await ready;
      return { doc, release };
    },
    record: (write) => undoableTree(write),
  });
}
