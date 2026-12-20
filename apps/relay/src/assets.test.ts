import { expect, test } from "vitest";
import * as Y from "yjs";
import { DEFAULT_RETENTION_DAYS, imageReferences, imageRetentionDays, imageType, parseAssetPath, parseLimit } from "./assets";

test("only positive repository ids and canonical image digests are routed", () => {
  const key = "a".repeat(64);
  expect(parseAssetPath("/assets/42/" + key)).toEqual({ repo: 42, key });
  for (const path of ["0/usage", "01/usage", "42/usage/", "42/abc", "42/" + key + "a"]) {
    expect(parseAssetPath("/assets/" + path)).toBeNull();
  }
});

test("quota uses decimal MB and zero pauses new images", () => {
  expect(parseLimit("0")).toBe(0);
  expect(parseLimit("4500")).toBe(4_500_000_000);
  for (const value of [null, "", "-1", "1e3", "4501", "2.1"]) expect(parseLimit(value)).toBeNull();
});

test("never accept SVG or HTML by trusting the upload MIME", () => {
  for (const data of ["<svg>", "<html>", "RIFF....AVI "]) expect(imageType(new TextEncoder().encode(data))).toBeNull();
  expect(imageType(new TextEncoder().encode("RIFF....WEBP"))).toBe("image/webp");
});

test("only live, nested image blocks count as references", () => {
  const doc = new Y.Doc();
  const parent = new Y.XmlElement("blockGroup");
  doc.getXmlFragment("content").push([parent]);
  const hash = "c".repeat(64);
  for (const type of ["paragraph", "image", "image"]) {
    const node = new Y.XmlElement(type);
    parent.push([node]);
    node.setAttribute("url", "revia-asset:" + hash);
  }
  expect(imageReferences(doc)).toEqual([hash]);
  parent.delete(1, 2);
  expect(imageReferences(doc)).toEqual([]);
});

test("images on a whiteboard count as references until they are deleted", () => {
  const doc = new Y.Doc();
  const board = doc.getMap<Y.Map<unknown>>("whiteboard");
  const hash = "d".repeat(64);
  const add = (id: string, type: string, src: string) => {
    const element = new Y.Map<unknown>();
    board.set(id, element);
    element.set("type", type);
    element.set("src", src);
  };
  add("a", "image", "revia-asset:" + hash);
  add("b", "image", "revia-local-image:x");
  add("c", "rect", "revia-asset:" + "e".repeat(64));
  expect(imageReferences(doc)).toEqual([hash]);
  board.delete("a");
  expect(imageReferences(doc)).toEqual([]);
});

test("image retention accepts only the offered choices", () => {
  const doc = new Y.Doc();
  expect(imageRetentionDays(doc)).toBe(DEFAULT_RETENTION_DAYS);
  for (const days of [1, 7, 30]) {
    doc.getMap("settings").set("imageRetentionDays", days);
    expect(imageRetentionDays(doc)).toBe(days);
  }
  for (const bad of [0, -1, 0.5, 2, "1", null]) {
    doc.getMap("settings").set("imageRetentionDays", bad);
    expect(imageRetentionDays(doc)).toBe(DEFAULT_RETENTION_DAYS);
  }
});

test("AVIF is recognized by a compatible brand, not only the major brand", () => {
  const box = (major: string, ...compatible: string[]) => {
    const brands = [major, "\0\0\0\0", ...compatible].join("");
    const size = 8 + brands.length;
    return Uint8Array.from([0, 0, 0, size, ...new TextEncoder().encode("ftyp" + brands), 0, 0, 0, 0]);
  };
  expect(imageType(box("mif1", "mif1", "miaf", "avif"))).toBe("image/avif");
  expect(imageType(box("avif", "mif1", "miaf"))).toBe("image/avif");
  // HEIC shares the MIAF container but is not a web image.
  expect(imageType(box("mif1", "mif1", "heic"))).toBeNull();
  expect(imageType(box("heic", "mif1", "avif").subarray(0, 12))).toBeNull();
});
