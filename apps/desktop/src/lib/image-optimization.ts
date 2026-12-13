import { translate } from "./i18n";

const TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"]);
const MAX_INPUT = 50_000_000;
const MAX_IMAGE = 2_000_000;
const TARGET = 500_000;

export function fitImage(width: number, height: number, edge: number) {
  const scale = Math.min(1, edge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function animated(file: Blob) {
  if (file.type === "image/gif") return true;
  if (file.type === "image/jpeg" || file.type === "image/bmp") return false;
  const header = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
  if (file.type === "image/webp") return header[12] === 86 && header[15] === 88 && !!(header[20]! & 2);
  const text = new TextDecoder("latin1").decode(header);
  return file.type === "image/avif" ? text.includes("avis") : text.includes("acTL");
}

/** Keep small images intact. Never silently flatten an animation to a single frame. */
export async function prepareImage(file: Blob): Promise<Blob> {
  if (!TYPES.has(file.type)) throw new Error(translate("editor.image.unsupportedType"));
  if (!file.size || file.size > MAX_INPUT) throw new Error(translate("editor.image.teamSize"));
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error(translate("editor.image.invalid"));
  try {
    if (await animated(file)) {
      if (file.size > MAX_IMAGE) throw new Error(translate("editor.image.animated"));
      return file;
    }
    const longest = Math.max(bitmap.width, bitmap.height);
    const original = file.type !== "image/bmp" && longest <= 2560 ? file : null;
    if (original && original.size <= TARGET) return original;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error(translate("editor.image.invalid"));
    let best = original;
    for (const edge of [2560, 1920, 1440, 1024]) {
      const { width, height } = fitImage(bitmap.width, bitmap.height, edge);
      if (canvas.width === width && canvas.height === height && best) continue;
      canvas.width = width;
      canvas.height = height;
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, 0, 0, width, height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.85));
      if (blob && (!best || blob.size < best.size)) best = blob;
      if (best && best.size <= TARGET) break;
    }
    if (!best || best.size > MAX_IMAGE) throw new Error(translate("editor.image.teamSize"));
    return best;
  } finally {
    bitmap.close();
  }
}

export async function imageHash(blob: Blob) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  return Array.from(digest, (n) => n.toString(16).padStart(2, "0")).join("");
}
