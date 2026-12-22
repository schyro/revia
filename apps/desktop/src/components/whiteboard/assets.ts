import { boxesIntersect, elementBounds, normalizeBox, type Box, type WhiteboardElement } from "@revia/core";
import { prepareImage, fitImage } from "../../lib/image-optimization";
import { readLocalImage, resolveImageUrl, saveLocalImage } from "../../lib/local-images";
import { MIN_WHITEBOARD_IMAGE_RELAY, useSession } from "../../lib/session";
import { assetTarget, imageResolver, readTeamImage, requireImageSupport, saveTeamImage, type AssetTarget } from "../../lib/team-images";
import { translate } from "../../lib/i18n";
import { contentBounds, drawElements, type BoardTheme, type Images } from "./render";

/** Where a board keeps its images: on this device, in a teamspace, or nowhere (signed out of one). */
export type ImageHome = "local" | AssetTarget | null;

/** A teammate's image may still be uploading, or the device may be offline; try again after this long. */
const RETRY_MS = 30_000;

/**
 * Loads board images into image elements, once per reference. `onLoad` runs whenever one
 * finishes so the board can redraw.
 */
export class ImageCache {
  readonly images = new Map<string, HTMLImageElement | null>();
  private resolver: ReturnType<typeof imageResolver> | null = null;
  private retries = new Set<number>();
  constructor(
    private onLoad: () => void,
    private home: ImageHome,
  ) {}

  private resolve(src: string): Promise<string> {
    if (this.home === "local") return resolveImageUrl(src, true);
    if (!this.home || !src.startsWith("revia-asset:")) return Promise.resolve("");
    this.resolver ??= imageResolver(this.home);
    return this.resolver.resolve(src);
  }

  request(srcs: Iterable<string>) {
    for (const src of srcs) {
      if (!src || this.images.has(src)) continue;
      this.images.set(src, null);
      const resolver = this.resolver;
      this.resolve(src).then(
        (url) => {
          if (!url) return;
          const image = new Image();
          image.onload = () => {
            this.images.set(src, image);
            this.onLoad();
          };
          image.src = url;
        },
        () => {
          // Disposed meanwhile: nobody is waiting for it.
          if (resolver && resolver !== this.resolver) return;
          const timer = window.setTimeout(() => {
            this.retries.delete(timer);
            this.images.delete(src);
            this.request([src]);
          }, RETRY_MS);
          this.retries.add(timer);
        },
      );
    }
  }

  /** Stops loading and frees the images' object URLs. The cache can be used again afterwards. */
  dispose() {
    for (const timer of this.retries) window.clearTimeout(timer);
    this.retries.clear();
    this.resolver?.dispose();
    this.resolver = null;
    this.images.clear();
  }
}

/** Largest edge of a newly placed image, in board units. */
const PLACED_EDGE = 480;

async function saveImage(file: File, home: ImageHome): Promise<string> {
  if (home === "local") return saveLocalImage(file);
  if (!home) throw new Error(translate("editor.image.unavailable"));
  requireImageSupport(home, MIN_WHITEBOARD_IMAGE_RELAY);
  return (await saveTeamImage(home, file)).url;
}

/**
 * The reference under which a board in `home` can show an image copied from another board:
 * `src` itself when both share a store, else that of a copy. `from` is the teamspace it was
 * copied in (null: the device workspace). Throws when the image cannot be read.
 */
export async function importImage(src: string, from: number | null, home: ImageHome): Promise<string> {
  const local = src.startsWith("revia-local-image:");
  if (local ? home === "local" : home && home !== "local" && home.repoId === from) return src;
  const space = useSession.getState().teamspaces.find((teamspace) => teamspace.repoId === from);
  const source = space ? assetTarget(space) : null;
  const blob = local ? await readLocalImage(src) : source ? await readTeamImage(source, src) : undefined;
  if (!blob) throw new Error(translate("whiteboard.imageFailed"));
  return saveImage(new File([blob], "image", { type: blob.type }), home);
}

/** Stores an image file where the board keeps its images and returns the reference and its placed size. */
export async function storeImage(file: File, home: ImageHome): Promise<{ src: string; w: number; h: number }> {
  const prepared = await prepareImage(file);
  const bitmap = await createImageBitmap(prepared);
  const size = fitImage(bitmap.width, bitmap.height, PLACED_EDGE);
  bitmap.close();
  const src = await saveImage(new File([prepared], file.name || "image", { type: prepared.type }), home);
  return { src, w: size.width, h: size.height };
}

/** Puts an image on the system clipboard at its full size, as PNG: the only image type clipboards take. */
export async function copyImage(image: HTMLImageElement): Promise<void> {
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No 2D canvas context");
  ctx.drawImage(image, 0, 0);
  const png = new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not encode the image"))), "image/png"),
  );
  // Pass the promise, so the write starts while the click still counts as a user action.
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

const EXPORT_PADDING = 32;
const EXPORT_SCALE = 2;
const MAX_EXPORT_EDGE = 8192;

/**
 * Renders elements to a PNG. With a single frame, the image is that frame's area (its
 * content clipped to it); otherwise the bounds of `targets`.
 */
export async function renderPng(
  all: WhiteboardElement[],
  targets: WhiteboardElement[],
  theme: BoardTheme,
  images: Images,
  frameName: string,
): Promise<Uint8Array | null> {
  const byId = new Map(all.map((el) => [el.id, el]));
  const frame = targets.length === 1 && targets[0]!.type === "frame" ? targets[0]! : null;
  let area: Box | null;
  let drawn: WhiteboardElement[];
  if (frame) {
    area = normalizeBox(frame);
    drawn = all.filter((el) => el.type !== "frame" && boxesIntersect(elementBounds(el, byId), area!));
  } else {
    area = contentBounds(targets, byId);
    drawn = targets;
  }
  if (!area || area.w <= 0 || area.h <= 0) return null;

  const padding = frame ? 0 : EXPORT_PADDING;
  const width = area.w + padding * 2;
  const height = area.h + padding * 2;
  const scale = Math.min(EXPORT_SCALE, MAX_EXPORT_EDGE / width, MAX_EXPORT_EDGE / height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale, (padding - area.x) * scale, (padding - area.y) * scale);
  if (frame) {
    ctx.beginPath();
    ctx.rect(area.x, area.y, area.w, area.h);
    ctx.clip();
  }
  drawElements(ctx, drawn, {
    byId,
    theme,
    images,
    editingId: null,
    faded: new Set(),
    frameName,
  });
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}
