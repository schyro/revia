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
import { ToolImages } from "./protocol";

/** Formats AI models read. Others (AVIF, BMP) are converted. */
const READABLE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
/** The relay's own limit; base64 makes it a third larger. Bigger device images are scaled down. */
const MAX_BYTES = 2_000_000;
/** All images of one answer together. */
const MAX_TOTAL_BYTES = 8_000_000;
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

/**
 * Reads images of a page. Only references that are on that page work. One that fails does not
 * hold back the others; it fails the call only when there is nothing else to show.
 */
export async function readPageImages(page: PageMeta, references: readonly string[]): Promise<ToolImages> {
  if (page.folder || page.kind === "database") throw new ToolError(`"${page.title || page.id}" has no images of its own.`);
  const onPage = await withDoc(docName.page(page.id), "read", (doc) =>
    page.whiteboard ? whiteboardImages(doc) : [...storedImages(doc.getXmlFragment("content"))],
  );
  const read = await Promise.allSettled(
    references.map(async (reference) => {
      if (!onPage.includes(reference)) {
        throw new ToolError(`That image is not on this page. ${onPage.length ? `Images on it: ${onPage.join(", ")}.` : "The page has no stored images."}`);
      }
      return forAgent(await readStored(reference));
    }),
  );
  const shown: { reference: string; blob: Blob }[] = [];
  const notShown: { image: string; reason: string }[] = [];
  let total = 0;
  read.forEach((result, index) => {
    const reference = references[index]!;
    if (result.status === "rejected") {
      const { reason } = result as { reason: unknown };
      notShown.push({ image: reference, reason: reason instanceof Error ? reason.message : String(reason) });
    } else if (total + result.value.size > MAX_TOTAL_BYTES) {
      notShown.push({ image: reference, reason: "It did not fit in this answer. Ask for it in another call." });
    } else {
      total += result.value.size;
      shown.push({ reference, blob: result.value });
    }
  });
  if (shown.length === 0) {
    throw new ToolError(notShown.length === 1 ? notShown[0]!.reason : notShown.map(({ image, reason }) => `${image}: ${reason}`).join("\n"));
  }
  const images = await Promise.all(
    shown.map(async ({ blob }) => {
      const url = await imageDataUrl(blob);
      return { data: url.slice(url.indexOf(",") + 1), mimeType: blob.type };
    }),
  );
  // The references in the order of the images that follow.
  return new ToolImages(images, { pageId: page.id, images: shown.map(({ reference }) => reference), ...(notShown.length ? { notShown } : {}) });
}
