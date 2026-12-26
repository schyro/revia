/** Reading the images stored on a page for agents. */
import { docName, readElements, type PageMeta } from "@revia/core";
import type * as Y from "yjs";
import { syncTarget } from "../docs";
import { fitImage } from "../image-optimization";
import { imageDataUrl, readLocalImage } from "../local-images";
import { readTeamImage } from "../team-images";
import { isLocalWorkspace, workspaceProvider } from "../workspace";
import { ToolError } from "./args";
import { STORED_IMAGE, storedImages } from "./content";
import { withDoc } from "./context";
import { ToolImage } from "./protocol";

/** Formats AI models read. Others (AVIF, BMP) are converted. */
const READABLE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
/** The relay's own limit; base64 makes it a third larger. Bigger device images are scaled down. */
const MAX_BYTES = 2_000_000;
/** Below the 90 seconds Rust waits for an answer. */
const READ_TIMEOUT_MS = 30_000;

/** References of the images on a whiteboard. */
export function whiteboardImages(doc: Y.Doc): string[] {
  return [...new Set(readElements(doc).flatMap((el) => (el.src && STORED_IMAGE.test(el.src) ? [el.src] : [])))];
}

/** The image as is when agents can read it, else a WebP copy that fits. */
async function forAgent(blob: Blob): Promise<Blob> {
  if (READABLE.has(blob.type) && blob.size <= MAX_BYTES) return blob;
  const bitmap = await createImageBitmap(blob).catch(() => null);
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!bitmap || !context) throw new ToolError("The image could not be decoded.");
  try {
    for (const edge of [2560, 1920, 1280]) {
      Object.assign(canvas, fitImage(bitmap.width, bitmap.height, edge));
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const copy = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.85));
      if (copy && copy.size <= MAX_BYTES) return copy;
    }
  } finally {
    bitmap.close();
  }
  throw new ToolError("The image is too large to send.");
}

async function readStored(reference: string): Promise<Blob> {
  if (/^revia-local-image:/i.test(reference)) {
    // Device images belong to the notes on this device, as in the editor.
    const blob = isLocalWorkspace() ? await readLocalImage(reference) : undefined;
    if (!blob) throw new ToolError("The image is not on this device.");
    return blob;
  }
  const target = syncTarget();
  const blob = target ? await readTeamImage(target, reference, AbortSignal.timeout(READ_TIMEOUT_MS)) : undefined;
  if (blob) return blob;
  throw new ToolError(
    workspaceProvider()?.wsconnected
      ? "The image could not be loaded: it was deleted, or the device it was added on has not uploaded it yet."
      : "Revia is offline and this image is not saved on this device. Try again when it is connected.",
  );
}

/** Reads one image of a page. Only references that are on that page work. */
export async function readPageImage(page: PageMeta, reference: string): Promise<ToolImage> {
  if (page.folder || page.kind === "database") throw new ToolError(`"${page.title || page.id}" has no images of its own.`);
  const images = await withDoc(docName.page(page.id), "read", (doc) =>
    page.whiteboard ? whiteboardImages(doc) : [...storedImages(doc.getXmlFragment("content"))],
  );
  if (!images.includes(reference)) {
    throw new ToolError(`That image is not on this page. ${images.length ? `Images on it: ${images.join(", ")}.` : "The page has no stored images."}`);
  }
  const blob = await forAgent(await readStored(reference));
  const url = await imageDataUrl(blob);
  return new ToolImage(url.slice(url.indexOf(",") + 1), blob.type, { pageId: page.id, image: reference });
}
