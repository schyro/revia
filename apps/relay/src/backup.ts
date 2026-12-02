import { backupPath } from "@revia/core/backup-path";
import { commitFiles } from "./git-commit";
import { GitHubClient, GitHubError, type InstallationRepo } from "./github-app";

/**
 * Workers on the free plan get 50 external subrequests per invocation; every
 * alarm is a new invocation. Keep a margin below that.
 */
export const EXTERNAL_REQUEST_BUDGET = 45;
/** Branch lookup, tree, commit, and ref update; blobs come on top, one per doc. */
const COMMIT_OVERHEAD = 4;
const MAX_DOCS_PER_COMMIT = 30;
const LIST_LIMIT = 1000;

export type DirtyEntry = { name: string; changedAt: number };

export type BackupDeps = {
  client: GitHubClient;
  listDirty: (limit: number) => DirtyEntry[];
  clear: (entries: DirtyEntry[]) => void;
  /** Latest persisted Yjs state of a room, or null if the room has none. */
  readState: (roomName: string) => Promise<Uint8Array | null>;
  /** Repos the GitHub App can write to, keyed by repo id. May use `client`. */
  getRepos: () => Promise<Map<number, InstallationRepo>>;
  /** Repo ids that failed earlier in this run; they are left dirty until the next run. */
  skip: Set<number>;
  log: (message: string) => void;
  now?: () => Date;
};

/** Splits a room name `<repoId>~<docName>`. */
export function parseRoomName(room: string): { repoId: number; docName: string } | null {
  const match = /^([1-9]\d{0,14})~(.+)$/.exec(room);
  return match ? { repoId: Number(match[1]), docName: match[2]! } : null;
}

/**
 * Backs up one batch: the dirty docs of the first repo not skipped yet, in one
 * commit. Returns whether more work remains for another invocation.
 */
export async function backupBatch(deps: BackupDeps): Promise<{ more: boolean }> {
  const dirty = deps.listDirty(LIST_LIMIT);
  const groups = new Map<number, { entry: DirtyEntry; docName: string }[]>();
  const invalid: DirtyEntry[] = [];
  for (const entry of dirty) {
    const parsed = parseRoomName(entry.name);
    if (!parsed) {
      invalid.push(entry);
      continue;
    }
    const group = groups.get(parsed.repoId) ?? [];
    group.push({ entry, docName: parsed.docName });
    groups.set(parsed.repoId, group);
  }
  if (invalid.length > 0) {
    deps.log(`backup: dropping ${invalid.length} entr(ies) with an invalid room name`);
    deps.clear(invalid);
  }

  const pending = [...groups.entries()].filter(([repoId]) => !deps.skip.has(repoId));
  if (pending.length === 0) return { more: false };
  const [repoId, group] = pending[0]!;

  let repo: InstallationRepo | undefined;
  try {
    repo = (await deps.getRepos()).get(repoId);
  } catch (error) {
    deps.log(`backup: cannot list app installations: ${describe(error)}`);
    for (const [id] of pending) deps.skip.add(id);
    return { more: false };
  }
  if (!repo) {
    deps.log(`backup: the GitHub App is not installed on repo ${repoId}; keeping ${group.length} doc(s) dirty`);
    deps.skip.add(repoId);
    return { more: pending.length > 1 };
  }

  const room = deps.client.requestCount + COMMIT_OVERHEAD;
  const capacity = Math.min(MAX_DOCS_PER_COMMIT, EXTERNAL_REQUEST_BUDGET - room);
  if (capacity < 1) return { more: true };

  const batch = group.slice(0, capacity);
  const files: { path: string; content: Uint8Array }[] = [];
  const empty: DirtyEntry[] = [];
  for (const { entry, docName } of batch) {
    const state = await deps.readState(entry.name);
    if (state) files.push({ path: backupPath(docName), content: state });
    else empty.push(entry);
  }
  if (empty.length > 0) deps.clear(empty);

  if (files.length > 0) {
    const stamp = (deps.now?.() ?? new Date()).toISOString();
    try {
      const sha = await commitFiles(deps.client, repo.token, {
        fullName: repo.fullName,
        branch: repo.defaultBranch,
        files,
        message: `Backup ${files.length} doc(s) at ${stamp}`,
      });
      deps.log(`backup: committed ${files.length} doc(s) to ${repo.fullName} (${sha.slice(0, 7)})`);
    } catch (error) {
      deps.log(`backup: commit to ${repo.fullName} failed: ${describe(error)}`);
      deps.skip.add(repoId);
      return { more: pending.length > 1 };
    }
  }
  deps.clear(batch.map(({ entry }) => entry).filter((entry) => !empty.includes(entry)));

  return { more: group.length > batch.length || pending.length > 1 };
}

function describe(error: unknown): string {
  if (error instanceof GitHubError) return `${error.status} ${error.method} ${error.path}: ${error.message}`;
  return error instanceof Error ? error.message : String(error);
}
