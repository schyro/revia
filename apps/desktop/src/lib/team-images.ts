import { create } from "zustand";
import type { SyncTarget } from "./docs";
import { translate, type MessageKey } from "./i18n";
import { imageCache } from "./image-cache";
import { imageHash, prepareImage } from "./image-optimization";
import { getTicket, supportsImages, useSession, type Teamspace } from "./session";

export type AssetTarget = Pick<SyncTarget, "repoId" | "relayUrl" | "getTicket"> & { user: { id: number } };

export function assetTarget(teamspace: Teamspace): AssetTarget | null {
  const { relay, user } = useSession.getState();
  if (!relay || !user) return null;
  return { repoId: teamspace.repoId, relayUrl: relay.url, user, getTicket: () => getTicket(teamspace) };
}

export function cachePrefix(target: AssetTarget) {
  return [new URL(target.relayUrl).origin, target.user.id, target.repoId, ""].join("|");
}

/** Throws unless the relay stores images and is at least `min` (default: the first one that does). */
export function requireImageSupport(target: AssetTarget, min?: string) {
  const { relay, user } = useSession.getState();
  if (relay?.url !== target.relayUrl || user?.id !== target.user.id) throw new Error(translate("editor.image.unavailable"));
  const supported = supportsImages(relay, min);
  if (!supported) throw new Error(translate(supported === false ? "relay.updateRequired" : "editor.image.unavailable"));
}

export async function assetRequest(target: AssetTarget, key: string, init: RequestInit = {}) {
  requireImageSupport(target);
  const ticket = await target.getTicket();
  requireImageSupport(target);
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + ticket);
  return fetch(new URL(`/assets/${target.repoId}/${key}`, target.relayUrl), {
    ...init, headers, credentials: "omit", redirect: "error", signal: init.signal ?? AbortSignal.timeout(30_000),
  });
}

async function upload(target: AssetTarget, hash: string, blob: Blob) {
  const response = await assetRequest(target, hash, { method: "PUT", body: blob });
  if (response.status === 507) return "editor.image.quota";
  if (response.status === 413) return "editor.image.teamSize";
  if (response.status === 415 || response.status === 422) return "editor.image.invalid";
  if (!response.ok) return "editor.image.unavailable";
  return null;
}

/** Upload results that do not change on retry. A full quota or an outage can clear up. */
const REJECTED = new Set<MessageKey>(["editor.image.teamSize", "editor.image.invalid"]);

type UploadState ={ prefix: string; pending: number; issue: MessageKey | null };
export const useUploads = create<UploadState>(() => ({ prefix: "", pending: 0, issue: null }));
const flushing = new Map<string, Promise<void>>();

/** Retry after a restart, a reconnect or a manual retry, even if the page is closed. */
export function flushImages(target: AssetTarget) {
  if (!supportsImages(useSession.getState().relay)) return Promise.resolve();
  const prefix = cachePrefix(target);
  const running = flushing.get(prefix);
  if (running) return running;
  const task = (async () => {
    const keys = await imageCache.pending(prefix);
    let issue: MessageKey | null = null;
    for (const key of keys) {
      const blob = await imageCache.get(String(key));
      const result = blob
        ? await upload(target, String(key).slice(prefix.length), blob).catch(() => "editor.image.pending" as const)
        : null;
      // The relay will never accept these bytes, so retrying would only hold back the rest
      // of the queue. The device keeps its cached copy; other devices cannot load it.
      if (result && !REJECTED.has(result)) {
        issue = result;
        break;
      }
      issue ??= result;
      await imageCache.uploaded(String(key));
    }
    const pending = (await imageCache.pending(prefix)).length;
    useUploads.setState({ prefix, pending, issue });
  })().catch((error) => console.error("Image queue unavailable", error)).finally(() => flushing.delete(prefix));
  flushing.set(prefix, task);
  return task;
}

export function startImageSync(target: AssetTarget) {
  const retry = () => void flushImages(target);
  retry();
  window.addEventListener("online", retry);
  const timer = window.setInterval(() => {
    const state = useUploads.getState();
    if (state.prefix === cachePrefix(target) && state.pending && navigator.onLine) retry();
  }, 60_000);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("online", retry);
  };
}

export async function saveTeamImage(target: AssetTarget, file: Blob, allowOffline = true) {
  requireImageSupport(target);
  const blob = await prepareImage(file);
  const hash = await imageHash(blob);
  const prefix = cachePrefix(target);
  const key = prefix + hash;
  // Only queue network failures. A rejected upload must not publish a broken reference.
  let offline = false;
  const error = await upload(target, hash, blob).catch(() => {
    offline = true;
    return null;
  });
  if (error) throw new Error(translate(error));
  if (offline) {
    requireImageSupport(target);
    if (!allowOffline) throw new Error(translate("editor.image.unavailable"));
    await imageCache.save(key, blob, true);
    useUploads.setState({ prefix, pending: (await imageCache.pending(prefix)).length, issue: "editor.image.pending" });
  } else {
    await imageCache.save(key, blob).catch(() => {});
  }
  const name = file instanceof File ? file.name : "image";
  return { url: "revia-asset:" + hash, name: file.type === blob.type ? name : name.replace(/\.[^.]+$/, "") + ".webp" };
}

const RETRY_DELAYS = [0, 1000, 3000, 8000, 20000];

async function download(target: AssetTarget, hash: string, signal: AbortSignal, delays = RETRY_DELAYS) {
  const key = cachePrefix(target) + hash;
  const cached = await imageCache.get(key).catch(() => undefined);
  if (cached) return cached;
  // The Yjs provider may have caught up before the uploading device drained its queue.
  for (const delay of delays) {
    if (delay) await new Promise((resolve) => window.setTimeout(resolve, delay));
    signal.throwIfAborted();
    const response = await assetRequest(target, hash, { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
    if (response.status === 404) continue;
    if (!response.ok) break;
    const blob = await response.blob();
    if (!/^image\/(png|jpeg|gif|webp|avif)$/.test(blob.type) || blob.size > 2_000_000 || await imageHash(blob) !== hash) break;
    await imageCache.save(key, blob).catch(() => {});
    return blob;
  }
  throw new Error(translate("editor.image.unavailable"));
}

/**
 * Bytes of a `revia-asset:` image for an export: the device cache first, then one request to the
 * relay (hash-checked like the editor's download, but without its retry waits). Undefined when the
 * reference is malformed or the bytes cannot be obtained (offline, deleted).
 */
export async function readTeamImage(target: AssetTarget, url: string, signal: AbortSignal = AbortSignal.timeout(60_000)) {
  const hash = /^revia-asset:([0-9a-f]{64})$/.exec(url)?.[1];
  if (!hash) return undefined;
  try {
    return await download(target, hash, signal, [0]);
  } catch {
    return undefined;
  }
}

/** Object URLs live only as long as this editor. Keep them out of shared Yjs state. */
export function imageResolver(target: AssetTarget) {
  const active = new AbortController();
  const files = new Map<string, Promise<string>>();
  const urls = new Set<string>();
  return {
    async resolve(url: string) {
      const hash = /^revia-asset:([0-9a-f]{64})$/.exec(url)?.[1];
      if (!hash) throw new Error(translate("editor.image.unavailable"));
      let result = files.get(hash);
      if (!result) {
        result = download(target, hash, active.signal).then((blob) => {
          active.signal.throwIfAborted();
          const value = URL.createObjectURL(blob);
          urls.add(value);
          return value;
        }).catch((error) => {
          files.delete(hash);
          throw error;
        });
        files.set(hash, result);
      }
      return result;
    },
    dispose() {
      active.abort();
      for (const url of urls) URL.revokeObjectURL(url);
      files.clear();
    },
  };
}
