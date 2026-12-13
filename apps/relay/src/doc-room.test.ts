/// <reference types="node" />
import { afterEach, expect, test, vi } from "vitest";
import * as Y from "yjs";

vi.mock("cloudflare:workers", () => ({ DurableObject: class {} }));
vi.mock("partyserver", () => ({ routePartykitRequest: () => null, Server: class {} }));
vi.mock("y-partyserver", () => ({
  YServer: class {
    document = new Y.Doc();
    constructor(public ctx: unknown, public env: unknown) {}
  },
}));

const { DocRoom } = await import("./index");

afterEach(() => vi.restoreAllMocks());

/** A page room whose snapshot holds one image and whose image store is unavailable. */
function pageRoom() {
  const source = new Y.Doc();
  const image = new Y.XmlElement("image");
  image.setAttribute("url", "revia-asset:" + "a".repeat(64));
  source.getXmlFragment("content").push([image]);
  const snapshot = Y.encodeStateAsUpdate(source);

  const kv = new Map<string, unknown>([["backup_queued", true], ["size_indexed", true]]);
  const sql = {
    exec(query: string) {
      if (query.startsWith("SELECT")) return { toArray: () => [{ idx: 0, data: snapshot.buffer }] };
      return { toArray: () => [] };
    },
  };
  const ctx = { storage: { sql, kv: { get: (key: string) => kv.get(key), put: (key: string, value: unknown) => kv.set(key, value) } } };
  const env = {
    AssetStore: { getByName: () => ({ setReferences: () => Promise.reject(new Error("storage unavailable")) }) },
    BackupRegistry: { getByName: () => ({ markDirty: async () => {}, recordSize: async () => {} }) },
  };
  const room = new DocRoom(ctx as never, env as never);
  Object.defineProperty(room, "name", { value: "42~page:p1" });
  return { room, kv };
}

test("an unavailable image store does not stop a page room from loading", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { room, kv } = pageRoom();
  await expect(room.onLoad()).resolves.toBeUndefined();
  expect(room.document.getXmlFragment("content").length).toBe(1);
  // The index stays stale, so the next load or save registers the references again.
  expect(kv.has("images")).toBe(false);
});
