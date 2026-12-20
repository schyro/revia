import * as Y from "yjs";

export const IMAGE_LIMIT = 2_000_000;
export const DEFAULT_LIMIT = 3_000_000_000;
export const MAX_LIMIT_MB = 4500;
export const DAY_MS = 86_400_000;
/** Retention periods a teamspace may choose for unused images. Anything else means the default. */
export const RETENTION_DAYS = [1, 7, 30] as const;
export const DEFAULT_RETENTION_DAYS = 30;

/**
 * The image retention chosen in the workspace doc (`settings.imageRetentionDays`). Any member
 * can write that map, so only the offered choices count; nothing else can shorten it.
 */
export function imageRetentionDays(doc: Y.Doc): number {
  const days = doc.getMap("settings").get("imageRetentionDays");
  return typeof days === "number" && (RETENTION_DAYS as readonly number[]).includes(days) ? days : DEFAULT_RETENTION_DAYS;
}

export function parseLimit(value: string | null): number | null {
  if (!value || !/^\d{1,4}$/.test(value) || Number(value) > MAX_LIMIT_MB) return null;
  return Number(value) * 1_000_000;
}

export function imageType(bytes: Uint8Array): string | null {
  const magic = String.fromCharCode(...bytes.subarray(0, 16));
  if (magic.startsWith("\x89PNG\r\n\x1a\n") && magic.slice(12) === "IHDR") return "image/png";
  if (magic.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (magic.startsWith("RIFF") && magic.slice(8, 12) === "WEBP") return "image/webp";
  if (magic.startsWith("GIF89a") || magic.startsWith("GIF87a")) return "image/gif";
  if (magic.slice(4, 8) === "ftyp" && ftypBrands(bytes).some((brand) => brand === "avif" || brand === "avis")) {
    return "image/avif";
  }
  return null;
}

/**
 * Major and compatible brands of a leading ISO BMFF `ftyp` box. Encoders may write a
 * generic major brand such as `mif1` and list `avif` only as compatible, which browsers
 * and the desktop client accept.
 */
function ftypBrands(bytes: Uint8Array): string[] {
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  if (size < 16 || size > 256 || size > bytes.length) return [];
  const brands = [String.fromCharCode(...bytes.subarray(8, 12))];
  for (let i = 16; i + 4 <= size; i += 4) brands.push(String.fromCharCode(...bytes.subarray(i, i + 4)));
  return brands;
}

const ASSET_URL = /^revia-asset:([a-f0-9]{64})$/;

/**
 * Only live BlockNote image nodes and whiteboard images pin files. Trash retains its content
 * until purged.
 */
export function imageReferences(doc: Y.Doc): string[] {
  const hashes = new Set<string>();
  // One map per whiteboard element, keyed by id (`packages/core/src/whiteboard.ts`).
  for (const element of doc.getMap("whiteboard").values()) {
    if (!(element instanceof Y.Map) || element.get("type") !== "image") continue;
    const src: unknown = element.get("src");
    const match = typeof src === "string" && ASSET_URL.exec(src);
    if (match) hashes.add(match[1]!);
  }
  const nodes = doc.getXmlFragment("content").createTreeWalker(() => true);
  for (const node of nodes) {
    if (!(node instanceof Y.XmlElement) || node.nodeName !== "image") continue;
    const url = node.getAttribute("url");
    const match = typeof url === "string" && ASSET_URL.exec(url);
    if (match) hashes.add(match[1]!);
  }
  return [...hashes].sort();
}

export function parseAssetPath(path: string) {
  const match = /^\/assets\/([1-9]\d{0,14})\/(usage|[a-f0-9]{64})$/.exec(path);
  return match ? { repo: Number(match[1]), key: match[2]! } : null;
}
