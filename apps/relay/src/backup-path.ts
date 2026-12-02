/**
 * Copy of `packages/core/src/backup-path.ts`, kept here so `apps/relay` builds
 * on its own (the "Deploy to Cloudflare" button copies only this directory).
 * It must stay identical to the core original; a core test checks
 * parity (packages/core/src/backup-path-relay-parity.test.ts).
 *
 * Maps Yjs doc names to file paths in a teamspace's backup repo and back.
 * Doc names contain ":", which Windows cannot check out, so known kinds get a
 * directory and anything else is percent-encoded under `other/`.
 * Kept free of other imports so the relay can bundle it alone.
 */

const DIRECTORIES: Record<string, string> = {
  workspace: "workspace",
  page: "pages",
  database: "databases",
};

const KINDS_BY_DIRECTORY = Object.fromEntries(Object.entries(DIRECTORIES).map(([kind, dir]) => [dir, kind]));

const SAFE_ID = /^[A-Za-z0-9_-]+$/;
const EXTENSION = ".yjs";

/** `page:<id>` -> `pages/<id>.yjs`; unknown or unsafe names -> `other/<encoded>.yjs`. */
export function backupPath(docName: string): string {
  const separator = docName.indexOf(":");
  if (separator > 0) {
    const directory = DIRECTORIES[docName.slice(0, separator)];
    const id = docName.slice(separator + 1);
    if (directory && SAFE_ID.test(id)) return `${directory}/${id}${EXTENSION}`;
  }
  return `other/${encodeURIComponent(docName)}${EXTENSION}`;
}

/** Inverse of `backupPath`. Returns null for paths that are not doc snapshots. */
export function docNameFromBackupPath(path: string): string | null {
  const match = /^([^/]+)\/([^/]+)\.yjs$/.exec(path);
  if (!match) return null;
  const [, directory, file] = match as unknown as [string, string, string];
  if (directory === "other") {
    try {
      const name = decodeURIComponent(file);
      return name.length > 0 ? name : null;
    } catch {
      return null;
    }
  }
  const kind = KINDS_BY_DIRECTORY[directory];
  return kind && SAFE_ID.test(file) ? `${kind}:${file}` : null;
}
