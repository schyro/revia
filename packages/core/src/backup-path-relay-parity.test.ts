// Parity check between this original and the relay's copy (apps/relay keeps its own
// so it deploys on its own). Lives here so the relay directory has no monorepo-only test.
import { describe, expect, it } from "vitest";
import * as core from "./backup-path";
import * as relay from "../../../apps/relay/src/backup-path";

const DOC_NAMES = [
  "workspace:1",
  "workspace:abc_DEF-123",
  "page:abc",
  "page:",
  "page:a/b",
  "page:a b",
  "page:ä",
  "database:x-y_z",
  "database:x.y",
  "comments:page:abc",
  "unknown:abc",
  ":abc",
  "abc",
  "",
  "page:%41",
  "a/b\\c?d#e",
  "émoji 🙂",
];

const PATHS = [
  "workspace/1.yjs",
  "pages/abc.yjs",
  "databases/x-y_z.yjs",
  "other/comments%3Apage%3Aabc.yjs",
  "other/.yjs",
  "other/%E0%A4%A.yjs",
  "pages/a.b.yjs",
  "pages/abc.txt",
  "unknown/abc.yjs",
  "pages/sub/abc.yjs",
  "abc.yjs",
  "",
];

describe("backup-path copy", () => {
  it("maps doc names like the core original", () => {
    for (const name of DOC_NAMES) expect(relay.backupPath(name)).toBe(core.backupPath(name));
  });

  it("maps paths back like the core original", () => {
    for (const path of [...PATHS, ...DOC_NAMES.map(core.backupPath)]) {
      expect(relay.docNameFromBackupPath(path)).toBe(core.docNameFromBackupPath(path));
    }
  });
});
