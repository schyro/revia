import { describe, expect, it } from "vitest";
import { commitFiles } from "./git-commit";
import { GitHubClient, GitHubError } from "./github-app";

interface RecordedCall {
  method: string;
  path: string;
  auth: string | undefined;
  body: any;
}

function setup(branchStatus = 200) {
  const calls: RecordedCall[] = [];
  let blob = 0;
  const fn = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const method = init.method ?? "GET";
    calls.push({
      method,
      path,
      auth: (init.headers as Record<string, string>).Authorization,
      body: init.body ? JSON.parse(init.body as string) : undefined,
    });
    if (path.includes("/branches/")) {
      if (branchStatus !== 200) return new Response(JSON.stringify({ message: "Branch not found" }), { status: branchStatus });
      return Response.json({ commit: { sha: "head1", commit: { tree: { sha: "tree0" } } } });
    }
    if (path.endsWith("/git/blobs")) return Response.json({ sha: `blob${++blob}` });
    if (path.endsWith("/git/trees")) return Response.json({ sha: "tree1" });
    if (path.endsWith("/git/commits")) return Response.json({ sha: "commit1" });
    return Response.json({});
  }) as unknown as typeof fetch;
  return { client: new GitHubClient(fn), calls };
}

describe("commitFiles", () => {
  it("runs the Git Data sequence and returns the new commit sha", async () => {
    const { client, calls } = setup();
    const binary = Uint8Array.from([0, 1, 127, 128, 200, 255]);
    const sha = await commitFiles(client, "tok", {
      fullName: "owner/data repo",
      branch: "feature/x",
      files: [
        { path: "a/one.bin", content: binary },
        { path: "two.bin", content: new Uint8Array(0) },
      ],
      message: "Backup",
    });
    expect(sha).toBe("commit1");
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /repos/owner/data%20repo/branches/feature/x",
      "POST /repos/owner/data%20repo/git/blobs",
      "POST /repos/owner/data%20repo/git/blobs",
      "POST /repos/owner/data%20repo/git/trees",
      "POST /repos/owner/data%20repo/git/commits",
      "PATCH /repos/owner/data%20repo/git/refs/heads/feature/x",
    ]);
    expect(calls.every((c) => c.auth === "Bearer tok")).toBe(true);
    expect(calls[1]?.body).toEqual({ content: "AAF/gMj/", encoding: "base64" });
    expect(calls[2]?.body).toEqual({ content: "", encoding: "base64" });
    expect(calls[3]?.body).toEqual({
      base_tree: "tree0",
      tree: [
        { path: "a/one.bin", mode: "100644", type: "blob", sha: "blob1" },
        { path: "two.bin", mode: "100644", type: "blob", sha: "blob2" },
      ],
    });
    expect(calls[4]?.body).toEqual({ message: "Backup", tree: "tree1", parents: ["head1"] });
    expect(calls[5]?.body).toEqual({ sha: "commit1", force: false });
    expect(client.requestCount).toBe(6);
  });

  it("encodes large content without overflowing the stack", async () => {
    const { client, calls } = setup();
    const big = new Uint8Array(1_000_000).fill(65);
    await commitFiles(client, "tok", { fullName: "o/r", branch: "main", files: [{ path: "big", content: big }], message: "m" });
    expect(atob(calls[1]?.body.content).length).toBe(1_000_000);
  });

  it.each([404, 409])("explains an empty repo on %i", async (status) => {
    const { client } = setup(status);
    const error = await commitFiles(client, "tok", { fullName: "o/r", branch: "main", files: [], message: "m" }).catch((e) => e);
    expect(error).toBeInstanceOf(GitHubError);
    expect(error.status).toBe(status);
    expect(error.message).toMatch(/no commits/);
    expect(error.message).toMatch(/README/);
  });

  it("rethrows other branch lookup errors", async () => {
    const { client } = setup(500);
    const error = await commitFiles(client, "tok", { fullName: "o/r", branch: "main", files: [], message: "m" }).catch((e) => e);
    expect(error.status).toBe(500);
    expect(error.message).not.toMatch(/README/);
  });
});
