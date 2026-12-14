import { boxesIntersect, elementBounds, normalizeBox, type Box, type WhiteboardElement } from "@revia/core";
import { prepareImage, fitImage } from "../../lib/image-optimization";
import { resolveImageUrl, saveLocalImage } from "../../lib/local-images";
import { contentBounds, drawElements, type BoardTheme, type Images } from "./render";

/**
 * Loads board images (device-local references) into image elements, once per reference.
 * `onLoad` runs whenever one finishes so the board can redraw.
 */
export class ImageCache {
  readonly images = new Map<string, HTMLImageElement | null>();
  constructor(private onLoad: () => void) {}

  request(srcs: Iterable<string>) {
    for (const src of srcs) {
      if (!src || this.images.has(src)) continue;
      this.images.set(src, null);
      void resolveImageUrl(src, true).then((url) => {
        if (!url) return;
        const image = new Image();
        image.onload = () => {
          this.images.set(src, image);
          this.onLoad();
        };
        image.src = url;
      });
    }
  }
}

/** Largest edge of a newly placed image, in board units. */
const PLACED_EDGE = 480;

/** Stores an image file on this device and returns the reference and its placed size. */
export async function storeImage(file: File): Promise<{ src: string; w: number; h: number }> {
  const prepared = await prepareImage(file);
  const bitmap = await createImageBitmap(prepared);
  const size = fitImage(bitmap.width, bitmap.height, PLACED_EDGE);
  bitmap.close();
  const src = await saveLocalImage(new File([prepared], file.name || "image", { type: prepared.type }));
  return { src, w: size.width, h: size.height };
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
