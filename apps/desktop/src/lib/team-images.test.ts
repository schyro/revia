import { afterEach, expect, test, vi } from "vitest";
import { fitImage, imageHash, prepareImage } from "./image-optimization";
import { assetRequest, cachePrefix, flushImages, saveTeamImage, useUploads } from "./team-images";
import { imageCache } from "./image-cache";

const target = { repoId: 5, relayUrl: "https://relay.test", user: { id: 7 }, getTicket: async () => "signed" };
const support = vi.fn(() => true);
vi.mock("./session", () => ({
  supportsImages: () => support(),
  useSession: { getState: () => ({ relay: { url: target.relayUrl }, user: target.user }) },
}));
vi.mock("./i18n", () => ({ translate: (key: string) => key }));
vi.mock("./image-cache", () => ({
  imageCache: { get: vi.fn(), save: vi.fn(async () => {}), pending: vi.fn(), uploaded: vi.fn() },
}));

afterEach(() => {
  support.mockReturnValue(true);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test("fit images without upscaling or losing extremely thin dimensions", () => {
  expect(fitImage(5120, 2880, 2560)).toEqual({ width: 2560, height: 1440 });
  expect(fitImage(80, 160, 2560)).toEqual({ width: 80, height: 160 });
  expect(fitImage(1, 8000, 1024)).toEqual({ width: 1, height: 1024 });
});

test("scope cached blobs to the relay, user and repository", () => {
  expect(new Set([target, { ...target, repoId: 6 }, { ...target, user: { id: 8 } },
    { ...target, relayUrl: "https://different.test" }].map(cachePrefix)).size).toBe(4);
});

test("never send a new session's ticket to a previously selected relay", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await expect(assetRequest({ ...target, relayUrl: "https://old.test" }, "usage")).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

test("legacy relays never upload, enqueue or drain pending images", async () => {
  support.mockReturnValue(false);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await expect(saveTeamImage(target, new Blob(["abc"], { type: "image/png" }))).rejects.toThrow("updateRequired");
  await flushImages(target);
  expect(imageCache.save).not.toHaveBeenCalled();
  expect(imageCache.pending).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

test("invalid input is rejected before decoding", async () => {
  await expect(prepareImage(new Blob(["svg"], { type: "image/svg+xml" }))).rejects.toThrow("unsupportedType");
  await expect(prepareImage(new Blob([], { type: "image/png" }))).rejects.toThrow("teamSize");
});

test("a quota error never publishes a reference or queues a retry", async () => {
  vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close() {} }));
  vi.stubGlobal("fetch", async () => new Response(null, { status: 507 }));
  await expect(saveTeamImage(target, new Blob(["abc"], { type: "image/png" }))).rejects.toThrow("quota");
  expect(imageCache.save).not.toHaveBeenCalled();
});

test("offline images survive in the pending store until a successful retry", async () => {
  const file = new File(["abc"], "test.png", { type: "image/png" });
  const hash = await imageHash(file);
  const key = cachePrefix(target) + hash;
  vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close() {} }));
  const fetch = vi.fn().mockRejectedValueOnce(new TypeError()).mockResolvedValue(new Response(null, { status: 201 }));
  vi.stubGlobal("fetch", fetch);
  vi.mocked(imageCache.pending).mockResolvedValueOnce([key]).mockResolvedValueOnce([key]).mockResolvedValue([]);
  vi.mocked(imageCache.get).mockResolvedValue(file);
  expect(await saveTeamImage(target, file)).toEqual({ name: file.name, url: "revia-asset:" + hash });
  expect(imageCache.save).toHaveBeenCalledWith(key, file, true);
  expect(useUploads.getState().pending).toBe(1);
  await flushImages(target);
  expect(fetch.mock.calls[1]![0].href).toBe("https://relay.test/assets/5/" + hash);
  expect(fetch.mock.calls[1]![1].headers.get("Authorization")).toBe("Bearer signed");
  expect(imageCache.uploaded).toHaveBeenCalledWith(key);
  expect(useUploads.getState().pending).toBe(0);
});

test("a rejected image leaves the queue so later images still upload", async () => {
  const prefix = cachePrefix(target);
  const rejected = prefix + "a".repeat(64);
  const valid = prefix + "b".repeat(64);
  const pending = new Set([rejected, valid]);
  vi.mocked(imageCache.pending).mockImplementation(async () => [...pending]);
  vi.mocked(imageCache.uploaded).mockImplementation(async (key) => void pending.delete(key));
  vi.mocked(imageCache.get).mockResolvedValue(new Blob(["abc"], { type: "image/avif" }));
  const fetch = vi.fn(async (url: URL) => new Response(null, { status: url.href.endsWith("a".repeat(64)) ? 415 : 201 }));
  vi.stubGlobal("fetch", fetch);
  await flushImages(target);
  expect(fetch.mock.calls.map(([url]) => url.href.slice(-1))).toEqual(["a", "b"]);
  expect(pending.size).toBe(0);
  expect(useUploads.getState()).toMatchObject({ pending: 0, issue: "editor.image.invalid" });
});
