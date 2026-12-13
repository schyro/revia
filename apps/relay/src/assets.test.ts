import { expect, test } from "vitest";
import * as Y from "yjs";
import { imageReferences, imageType, parseAssetPath, parseLimit } from "./assets";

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
