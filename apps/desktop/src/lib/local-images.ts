import { translate } from "./i18n";

const DB_NAME = "revia-local-images";
const STORE = "images";
const MAX_BYTES = 10 * 1024 * 1024;
const TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"]);
const LOCAL_URL = /^revia-local-image:([0-9a-f-]{36})$/i;

function openImageStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function imageDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Persists the bytes on this device. Page documents only carry an opaque reference. */
export async function saveLocalImage(file: File): Promise<string> {
  if (!TYPES.has(file.type)) throw new Error(translate("editor.image.unsupportedType"));
  if (file.size === 0 || file.size > MAX_BYTES) throw new Error(translate("editor.image.sizeLimit"));

  const id = crypto.randomUUID();
  const db = await openImageStore();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      transaction.objectStore(STORE).add(file, id);
    });
  } finally {
    db.close();
  }
  return `revia-local-image:${id}`;
}

/** Read bytes only for local display or an explicit move of a device note. */
export async function readLocalImage(url: string): Promise<Blob | undefined> {
  const match = LOCAL_URL.exec(url);
  if (!match) return;
  const db = await openImageStore();
  try {
    return await new Promise<Blob | undefined>((resolve, reject) => {
      const request = db.transaction(STORE).objectStore(STORE).get(match[1]!);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

/** Resolves local images for display and downloading only in the device workspace. */
export async function resolveImageUrl(url: string, local: boolean): Promise<string> {
  if (!LOCAL_URL.test(url)) return url;
  if (!local) return "";
  try {
    const file = await readLocalImage(url);
    return file ? await imageDataUrl(file) : "";
  } catch (error) {
    console.error("Could not load the local image", error);
    return "";
  }
}
