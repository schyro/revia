/// <reference types="node" />
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { createHash } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import { AssetStore, assetRequest } from "./asset-store";
import { RETENTION } from "./assets";
import { signTicket } from "./auth";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(public ctx: DurableObjectState) {}
  },
}));

// Exercise the actual schema and cleanup queries against SQLite with a controllable clock.
function fixture() {
  const db = new DatabaseSync(":memory:");
  const kv = new Map();
  const sql = {
    exec(query: string, ...args: SQLInputValue[]) {
      if (query.includes("CREATE TABLE")) return db.exec(query);
      const statement = db.prepare(query);
      if (query.trimStart().startsWith("SELECT")) {
        return { toArray: () => statement.all(...args), one: () => statement.get(...args) };
      }
      return { rowsWritten: statement.run(...args).changes };
    },
  };
  const storage = { sql, kv: { get: kv.get.bind(kv), put: kv.set.bind(kv) }, transactionSync: (fn: () => void) => fn() };
  const store = new AssetStore({ storage } as unknown as DurableObjectState, {} as Env);
  return { store, db };
}

afterEach(() => vi.useRealTimers());

test("retention starts at last unlink and protects shared and late-arriving images", async () => {
  vi.useFakeTimers();
  const { store, db } = fixture();
  const bytes = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64"));
  const hash = createHash("sha256").update(bytes).digest("hex");
  const insert = (repo: number) => store.fetch(new Request(`https://relay.test/assets/${repo}/${hash}`, {
    method: "PUT", headers: { "Content-Type": "image/png" }, body: bytes,
  }));
  await insert(1);
  store.setReferences(1, "page:a", [hash]);
  store.setReferences(1, "page:b", [hash]);
  store.setReferences(2, "page:b", [hash]);
  await insert(2);
  expect(store.usage(2).used).toBe(2 * bytes.length);
  store.setReferences(1, "page:a", []);
  vi.advanceTimersByTime(RETENTION + 1);
  store.sweep();
  expect(store.usage(1).images.count).toBe(1);
  store.setReferences(1, "page:b", []);
  vi.advanceTimersByTime(RETENTION - 1);
  store.sweep();
  expect(store.usage(1).images.count).toBe(1);
  vi.advanceTimersByTime(2);
  store.sweep();
  expect(store.usage(1).images.count).toBe(0);
  expect(store.usage(2).images.count).toBe(1);
  expect(store.usage(2).used).toBe(bytes.length);
  expect(db.prepare("SELECT repo FROM chunks").all()).toEqual([{ repo: 2 }]);
  db.close();
});

test("a signed ticket grants storage visibility but only the configured admin can change the quota", async () => {
  const { store, db } = fixture();
  const env = {
    STORAGE_ADMIN_ID: "123", TICKET_SECRET: "test",
    AssetStore: { getByName: () => store }, BackupRegistry: { getByName: () => ({ documentUsage: () => ({}) }) },
  } as unknown as Env;
  async function request(userId: number, method: string) {
    const token = await signTicket("test", { repoId: 5, login: "owner", userId, exp: Date.now() + 60_000 });
    return assetRequest(new Request("https://relay.test/assets/5/usage", {
      method, headers: { Authorization: "Bearer " + token, "X-Image-Limit-MB": "4100" },
    }), env);
  }
  expect(await (await request(456, "GET")).json()).toMatchObject({ editable: false, limit: 3_000_000_000 });
  expect((await request(456, "PUT")).status).toBe(403);
  expect(await (await request(123, "PUT")).json()).toMatchObject({ editable: true, limit: 4_100_000_000 });
  db.close();
});
