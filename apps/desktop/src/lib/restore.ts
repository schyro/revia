import * as Y from "yjs";
import { docName, docNameFromBackupPath } from "@revia/core";
import { githubGet } from "./auth-api";
import { acquireDoc, restoreOrigin, syncTarget, waitForSync } from "./docs";
import type { Teamspace } from "./session";

const SYNC_TIMEOUT_MS = 20_000;
const CONCURRENCY = 3;

export type RestoreResult = {
  restored: number;
  failed: { name: string; error: string }[];
  warnings: string[];
};

export type RestoreDeps = {
  githubGet: <T>(path: string) => Promise<T>;
  openDoc: (name: string) => ReturnType<typeof acquireDoc>;
  waitForSync: typeof waitForSync;
  /** Repo id the doc layer currently syncs to, or null. */
  syncRepoId: () => number | null;
  concurrency: number;
  syncTimeoutMs: number;
};

const defaultDeps: RestoreDeps = {
  githubGet,
  openDoc: acquireDoc,
  waitForSync,
  syncRepoId: () => syncTarget()?.repoId ?? null,
  concurrency: CONCURRENCY,
  syncTimeoutMs: SYNC_TIMEOUT_MS,
};

type TreeEntry = { path: string; type: string; sha: string };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function decodeBase64(content: string): Uint8Array {
  const binary = atob(content.replace(/\s/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Path segment for a branch name; slashes stay, other reserved characters are escaped. */
function branchPath(branch: string): string {
  return branch.split("/").map(encodeURIComponent).join("/");
}

/**
 * Merges the latest relay backup of a teamspace (binary Yjs snapshots committed to
 * its data repo) into the local docs, which then sync to the relay. Applying a
 * snapshot is an ordinary CRDT merge: newer edits survive and nothing duplicates.
 * Docs are never rebuilt from JSON. Refuses to run unless the doc layer syncs to
 * this teamspace, because the restored state must reach this teamspace's relay rooms.
 */
export async function restoreFromBackup(
  teamspace: Teamspace,
  onProgress?: (done: number, total: number) => void,
  overrides: Partial<RestoreDeps> = {},
): Promise<RestoreResult> {
  const deps = { ...defaultDeps, ...overrides };
  if (deps.syncRepoId() !== teamspace.repoId) {
    throw new Error("Restore only works for the active teamspace while signed in and syncing.");
  }

  const repo = `/repos/${teamspace.fullName}`;
  const { default_branch } = await deps.githubGet<{ default_branch: string }>(repo);
  const tree = await deps.githubGet<{ tree: TreeEntry[]; truncated?: boolean }>(
    `${repo}/git/trees/${branchPath(default_branch)}?recursive=1`,
  );

  const warnings: string[] = [];
  if (tree.truncated) {
    warnings.push("GitHub truncated the file list of the backup repo, so some documents may be missing from this restore.");
  }

  const workspaceName = docName.workspace(String(teamspace.repoId));
  const snapshots: { name: string; sha: string }[] = [];
  for (const entry of tree.tree) {
    if (entry.type !== "blob") continue;
    const name = docNameFromBackupPath(entry.path);
    if (!name) continue;
    if (name.startsWith("workspace:") && name !== workspaceName) {
      warnings.push(`Skipped ${entry.path}: it belongs to a different workspace.`);
      continue;
    }
    snapshots.push({ name, sha: entry.sha });
  }
  // The workspace doc goes first so the page list is back before page contents.
  snapshots.sort((a, b) => Number(b.name === workspaceName) - Number(a.name === workspaceName));
  if (!snapshots.some((s) => s.name === workspaceName)) {
    warnings.push("The backup has no workspace snapshot, so the page list was not restored.");
  }

  const total = snapshots.length;
  const failed: RestoreResult["failed"] = [];
  const unsynced: string[] = [];
  let restored = 0;
  let done = 0;
  onProgress?.(0, total);

  const restoreOne = async ({ name, sha }: { name: string; sha: string }) => {
    const blob = await deps.githubGet<{ content: string; encoding: string }>(`${repo}/git/blobs/${sha}`);
    if (blob.encoding !== "base64") throw new Error(`Unexpected blob encoding "${blob.encoding}"`);
    const update = decodeBase64(blob.content);

    const opened = deps.openDoc(name);
    try {
      await opened.ready;
      Y.applyUpdate(opened.doc, update, restoreOrigin);
      const provider = opened.handle().provider;
      if (provider && !(await deps.waitForSync(provider, deps.syncTimeoutMs))) unsynced.push(name);
    } finally {
      opened.release();
    }
  };

  const runWorker = async (queue: typeof snapshots) => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      try {
        await restoreOne(next);
        restored += 1;
      } catch (error) {
        failed.push({ name: next.name, error: errorMessage(error) });
      }
      done += 1;
      onProgress?.(done, total);
    }
  };

  // Workspace doc alone first, then everything else in parallel.
  const rest = [...snapshots];
  const first = rest[0]?.name === workspaceName ? [rest.shift()!] : [];
  await runWorker(first);
  await Promise.all(Array.from({ length: Math.max(1, deps.concurrency) }, () => runWorker(rest)));

  if (unsynced.length > 0) {
    warnings.push(
      `${unsynced.length} ${unsynced.length === 1 ? "document was" : "documents were"} restored on this device but did not finish syncing in time. They upload when the connection recovers.`,
    );
  }
  return { restored, failed, warnings };
}
