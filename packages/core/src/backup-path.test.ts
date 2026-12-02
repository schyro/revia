import { describe, expect, it } from "vitest";
import { backupPath, docNameFromBackupPath } from "./backup-path";

describe("backupPath", () => {
  it("puts known kinds into their directory", () => {
    expect(backupPath("workspace:123")).toBe("workspace/123.yjs");
    expect(backupPath("page:3f2a-b1")).toBe("pages/3f2a-b1.yjs");
    expect(backupPath("database:abc_1")).toBe("databases/abc_1.yjs");
  });

  it("encodes unknown kinds and unsafe ids under other/", () => {
    expect(backupPath("people:1")).toBe("other/people%3A1.yjs");
    expect(backupPath("page:../x")).toBe("other/page%3A..%2Fx.yjs");
    expect(backupPath("plain")).toBe("other/plain.yjs");
  });

  it("round-trips", () => {
    for (const name of ["workspace:1", "page:a-b", "database:c", "people:1", "page:../x", "plain", "a:b:c"]) {
      expect(docNameFromBackupPath(backupPath(name))).toBe(name);
    }
  });

  it("ignores files that are not snapshots", () => {
    expect(docNameFromBackupPath("README.md")).toBeNull();
    expect(docNameFromBackupPath("pages/x.json")).toBeNull();
    expect(docNameFromBackupPath("pages/a/b.yjs")).toBeNull();
    expect(docNameFromBackupPath("unknown/x.yjs")).toBeNull();
    expect(docNameFromBackupPath("other/%E0.yjs")).toBeNull();
  });
});
