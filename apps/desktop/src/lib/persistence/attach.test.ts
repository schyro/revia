import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

const store = vi.hoisted(() => ({
  storeLoad: vi.fn(async (_doc: string): Promise<Uint8Array[]> => []),
  storeAppend: vi.fn(async (_doc: string, _update: Uint8Array) => 1),
  storeReplace: vi.fn(async (_doc: string, _state: Uint8Array) => {}),
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));
vi.mock("./local-store", () => store);

const { attachLocalPersistence, compactLocal, flushLocal } = await import("./attach");
const { usePersistenceStatus } = await import("./status");

function edit(doc: Y.Doc, text: string) {
  doc.getText("t").insert(0, text);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  store.storeAppend.mockReset().mockResolvedValue(1);
  store.storeReplace.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("attachLocalPersistence", () => {
  it("marks a doc failing while its write retries and clears it on success", async () => {
    const doc = new Y.Doc();
    const persistence = await attachLocalPersistence(doc, "page-a");
    store.storeAppend.mockRejectedValueOnce(new Error("database is locked"));

    edit(doc, "hello");
    await vi.advanceTimersByTimeAsync(0);
    expect(usePersistenceStatus.getState().failing.has("page-a")).toBe(true);

    await vi.advanceTimersByTimeAsync(500);
    expect(store.storeAppend).toHaveBeenCalledTimes(2);
    expect(usePersistenceStatus.getState().failing.has("page-a")).toBe(false);
    persistence.destroy();
  });

  it("flushes writes of a doc that was already detached", async () => {
    const doc = new Y.Doc();
    const persistence = await attachLocalPersistence(doc, "page-b");
    let finish!: () => void;
    store.storeAppend.mockImplementationOnce(() => new Promise<number>((resolve) => (finish = () => resolve(1))));

    edit(doc, "last words");
    persistence.destroy();
    const flushed = flushLocal(2000);
    await vi.advanceTimersByTimeAsync(100);
    finish();
    await expect(flushed).resolves.toBe(true);
  });

  it("resolves compactLocal after a failed attempt and keeps retrying", async () => {
    const doc = new Y.Doc();
    const persistence = await attachLocalPersistence(doc, "page-c");
    store.storeReplace.mockRejectedValueOnce(new Error("disk full"));

    await compactLocal(doc);
    expect(store.storeReplace).toHaveBeenCalledTimes(1);
    expect(usePersistenceStatus.getState().failing.has("page-c")).toBe(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(store.storeReplace).toHaveBeenCalledTimes(2);
    expect(usePersistenceStatus.getState().failing.has("page-c")).toBe(false);
    persistence.destroy();
  });

  it("resolves compactLocal while an earlier write keeps failing", async () => {
    const doc = new Y.Doc();
    const persistence = await attachLocalPersistence(doc, "page-d");
    store.storeAppend.mockRejectedValue(new Error("database is locked"));

    edit(doc, "stuck");
    await compactLocal(doc);
    expect(store.storeReplace).not.toHaveBeenCalled();
    persistence.destroy();
  });

  it("queues one compaction for a backlog of appends past the threshold", async () => {
    const doc = new Y.Doc();
    const persistence = await attachLocalPersistence(doc, "page-e");
    store.storeAppend.mockResolvedValue(500);

    for (const text of ["a", "b", "c"]) edit(doc, text);
    await flushLocal(2000);
    // Queues of earlier tests may still retry during the flush; count this doc's calls.
    const calls = (mock: { mock: { calls: unknown[][] } }) => mock.mock.calls.filter(([name]) => name === "page-e").length;
    expect(calls(store.storeAppend)).toBe(3);
    expect(calls(store.storeReplace)).toBe(1);
    persistence.destroy();
  });
});
