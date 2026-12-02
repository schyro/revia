/// <reference types="node" />
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GitHubClient, GitHubError, createAppJwt, importAppPrivateKey, listInstallationRepos } from "./github-app";

const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pkcs1 = pair.privateKey.export({ type: "pkcs1", format: "pem" }) as string;
const pkcs8 = pair.privateKey.export({ type: "pkcs8", format: "pem" }) as string;
const publicKey = createPublicKey(pair.privateKey);

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function fakeFetch(respond: (call: Call) => { status?: number; json?: unknown }) {
  const calls: Call[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    const call: Call = {
      url,
      method: init.method ?? "GET",
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(init.body as string) : undefined,
    };
    calls.push(call);
    const { status = 200, json = {} } = respond(call);
    return new Response(JSON.stringify(json), { status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

function decodeJson(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

describe("importAppPrivateKey + createAppJwt", () => {
  const now = 1_700_000_000_500;

  async function check(pem: string) {
    const key = await importAppPrivateKey(pem);
    const jwt = await createAppJwt(key, "Iv1.abc", now);
    const [h, c, s] = jwt.split(".") as [string, string, string];
    expect(decodeJson(h)).toEqual({ alg: "RS256", typ: "JWT" });
    const iat = Math.floor(now / 1000) - 60;
    expect(decodeJson(c)).toEqual({ iat, exp: iat + 600, iss: "Iv1.abc" });
    expect(verify("sha256", Buffer.from(`${h}.${c}`), publicKey, Buffer.from(s, "base64url"))).toBe(true);
  }

  it("imports PKCS#1 PEM", () => check(pkcs1));
  it("imports PKCS#8 PEM", () => check(pkcs8));
  it("tolerates CRLF", () => check(pkcs1.replace(/\n/g, "\r\n")));
  it("tolerates literal backslash-n escapes on one line", () => check(pkcs1.trim().replace(/\n/g, "\\n")));
  it("rejects garbage", async () => {
    await expect(importAppPrivateKey("nope")).rejects.toThrow();
  });
});

describe("GitHubClient", () => {
  it("sends headers, counts requests, and throws GitHubError without the token", async () => {
    const { fn, calls } = fakeFetch((c) =>
      c.url.endsWith("/ok") ? { json: { a: 1 } } : { status: 403, json: { message: "Nope" } },
    );
    const client = new GitHubClient(fn);
    expect(await client.request("GET", "/ok", { token: "secret-token" })).toEqual({ a: 1 });
    expect(calls[0]?.url).toBe("https://api.github.com/ok");
    expect(calls[0]?.headers).toMatchObject({
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "revia-relay",
      Authorization: "Bearer secret-token",
    });
    const error = (await client.request("POST", "/bad", { token: "secret-token", body: { x: 1 } }).catch((e: unknown) => e)) as GitHubError;
    expect(error).toBeInstanceOf(GitHubError);
    expect(error).toMatchObject({ status: 403, method: "POST", path: "/bad" });
    expect(error.message).toContain("Nope");
    expect(error.message).not.toContain("secret-token");
    expect(client.requestCount).toBe(2);
  });
});

describe("listInstallationRepos", () => {
  it("builds a map keyed by repo id with the right auth per call", async () => {
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.endsWith("/app/installations?per_page=100")) return { json: [{ id: 1 }, { id: 2 }] };
      if (c.url.endsWith("/app/installations/1/access_tokens")) return { json: { token: "t1", expires_at: "2026-01-01T00:00:00Z" } };
      if (c.url.endsWith("/app/installations/2/access_tokens")) return { json: { token: "t2", expires_at: "2026-01-01T01:00:00Z" } };
      if (c.headers.Authorization === "Bearer t1")
        return { json: { repositories: [{ id: 10, full_name: "o/a", default_branch: "main" }] } };
      return { json: { repositories: [{ id: 20, full_name: "o/b", default_branch: "trunk" }] } };
    });
    const client = new GitHubClient(fn);
    const map = await listInstallationRepos(client, "jwt");
    expect(map.get(10)).toEqual({
      installationId: 1,
      token: "t1",
      tokenExpiresAt: Date.parse("2026-01-01T00:00:00Z"),
      fullName: "o/a",
      defaultBranch: "main",
    });
    expect(map.get(20)).toMatchObject({ installationId: 2, token: "t2", fullName: "o/b", defaultBranch: "trunk" });
    expect(calls.map((c) => [c.method, new URL(c.url).pathname, c.headers.Authorization])).toEqual([
      ["GET", "/app/installations", "Bearer jwt"],
      ["POST", "/app/installations/1/access_tokens", "Bearer jwt"],
      ["GET", "/installation/repositories", "Bearer t1"],
      ["POST", "/app/installations/2/access_tokens", "Bearer jwt"],
      ["GET", "/installation/repositories", "Bearer t2"],
    ]);
    expect(client.requestCount).toBe(5);
  });
});

describe("GitHubClient default fetch", () => {
  it("calls the global fetch without binding it to the client", async () => {
    const original = globalThis.fetch;
    let receiver: unknown = "unset";
    globalThis.fetch = function (this: unknown) {
      receiver = this;
      return Promise.resolve(Response.json({ ok: true }));
    } as typeof fetch;
    try {
      const client = new GitHubClient();
      await client.request("GET", "/user");
      expect(receiver).not.toBe(client);
    } finally {
      globalThis.fetch = original;
    }
  });
});
