import { describe, expect, it } from "vitest";
import { backupBatch, parseRoomName, type BackupDeps, type DirtyEntry } from "./backup";
import { GitHubClient, type InstallationRepo } from "./github-app";

type Call = { method: string; path: string; body?: unknown };

/** Fake GitHub that accepts every Git Data call for repos it knows, or fails one path. */
function fakeGitHub(failPath?: RegExp) {
  const calls: Call[] = [];
  let blob = 0;
  const fetchFn = (async (url: string, init: RequestInit) => {
    const path = url.replace("https://api.github.com", "");
    const method = init.method ?? "GET";
    calls.push({ method, path, body: init.body ? JSON.parse(init.body as string) : undefined });
    if (failPath?.test(path)) return Response.json({ message: "boom" }, { status: 500 });
    if (path.includes("/branches/")) return Response.json({ commit: { sha: "head", commit: { tree: { sha: "tree0" } } } });
    if (path.endsWith("/git/blobs")) return Response.json({ sha: `blob${++blob}` });
    if (path.endsWith("/git/trees")) return Response.json({ sha: "tree1" });
    if (path.endsWith("/git/commits")) return Response.json({ sha: "commit1abcdef" });
    if (path.includes("/git/refs/")) return Response.json({});
    return Response.json({ message: "not found" }, { status: 404 });
  }) as unknown as typeof fetch;
  return { client: new GitHubClient(fetchFn), calls };
}

function repo(fullName: string): InstallationRepo {
  return { installationId: 1, token: "t", tokenExpiresAt: Date.now() + 3600_000, fullName, defaultBranch: "main" };
}

function setup(dirty: DirtyEntry[], options: { repos?: Map<number, InstallationRepo>; failPath?: RegExp; empty?: string[] } = {}) {
  const github = fakeGitHub(options.failPath);
  const store = [...dirty];
  const cleared: string[] = [];
  const logs: string[] = [];
  const deps: BackupDeps = {
    client: github.client,
    skip: new Set(),
    listDirty: (limit) => store.slice(0, limit),
    clear: (entries) => {
      for (const entry of entries) {
        const index = store.findIndex((e) => e.name === entry.name && e.changedAt === entry.changedAt);
        if (index >= 0) store.splice(index, 1);
        cleared.push(entry.name);
      }
    },
    readState: async (room) => (options.empty?.includes(room) ? null : new Uint8Array([1, 2, room.length])),
    getRepos: async () => options.repos ?? new Map([[10, repo("acme/data")], [20, repo("acme/other")]]),
    log: (message) => logs.push(message),
    now: () => new Date("2026-12-01T00:00:00Z"),
  };
  return { deps, github, store, cleared, logs };
}

const entry = (name: string, changedAt = 1): DirtyEntry => ({ name, changedAt });

describe("parseRoomName", () => {
  it("splits repo id and doc name", () => {
    expect(parseRoomName("10~page:abc")).toEqual({ repoId: 10, docName: "page:abc" });
    expect(parseRoomName("page:abc")).toBeNull();
    expect(parseRoomName("0~page:abc")).toBeNull();
  });
});

describe("backupBatch", () => {
  it("commits one repo's docs at their backup paths and clears them", async () => {
    const { deps, github, store, cleared } = setup([entry("10~workspace:10"), entry("20~page:x"), entry("10~page:a")]);
    const result = await backupBatch(deps);

    expect(cleared).toEqual(["10~workspace:10", "10~page:a"]);
    expect(store.map((e) => e.name)).toEqual(["20~page:x"]);
    expect(result.more).toBe(true);
    const tree = github.calls.find((c) => c.path.endsWith("/git/trees"))!.body as { tree: { path: string }[] };
    expect(tree.tree.map((t) => t.path)).toEqual(["workspace/10.yjs", "pages/a.yjs"]);
    expect(github.calls.every((c) => !c.path.includes("acme/other"))).toBe(true);
  });

  it("skips repos without an installation and keeps their docs dirty", async () => {
    const { deps, store, logs } = setup([entry("30~page:a"), entry("10~page:b")]);
    expect(await backupBatch(deps)).toEqual({ more: true });
    expect(deps.skip.has(30)).toBe(true);
    expect(store).toHaveLength(2);
    expect(logs[0]).toContain("not installed on repo 30");

    expect(await backupBatch(deps)).toEqual({ more: false });
    expect(store.map((e) => e.name)).toEqual(["30~page:a"]);
  });

  it("keeps docs dirty and skips the repo when the commit fails", async () => {
    const { deps, store } = setup([entry("10~page:a")], { failPath: /git\/trees$/ });
    expect(await backupBatch(deps)).toEqual({ more: false });
    expect(store).toHaveLength(1);
    expect(deps.skip.has(10)).toBe(true);
  });

  it("clears rooms without persisted state without committing them", async () => {
    const { deps, github, cleared } = setup([entry("10~page:gone")], { empty: ["10~page:gone"] });
    await backupBatch(deps);
    expect(cleared).toEqual(["10~page:gone"]);
    expect(github.calls).toHaveLength(0);
  });

  it("limits a batch to the subrequest budget", async () => {
    const dirty = Array.from({ length: 50 }, (_, i) => entry(`10~page:p${i}`));
    const { deps, github, store } = setup(dirty);
    expect(await backupBatch(deps)).toEqual({ more: true });
    expect(store).toHaveLength(20);
    expect(github.client.requestCount).toBeLessThanOrEqual(45);
  });

  it("does not clear an entry that changed again after it was listed", async () => {
    const { deps, store } = setup([entry("10~page:a", 1)]);
    const readState = deps.readState;
    deps.readState = async (room) => {
      store[0] = entry("10~page:a", 2);
      return readState(room);
    };
    await backupBatch(deps);
    expect(store).toEqual([entry("10~page:a", 2)]);
  });
});
