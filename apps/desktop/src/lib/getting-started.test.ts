// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import * as Y from "yjs";
import { yXmlFragmentToBlocks } from "@blocknote/core/yjs";
import { gettingStartedBlocks, writeGettingStarted } from "./getting-started";
import { headlessEditor } from "./transfer/headless";

describe("getting started guide", () => {
  test("has headings, bullets and a checklist", () => {
    const blocks = gettingStartedBlocks();
    const types = blocks.map((block) => block.type);
    expect(types).toContain("heading");
    expect(types).toContain("bulletListItem");
    expect(types.filter((type) => type === "checkListItem").length).toBeGreaterThanOrEqual(3);
  });

  test("fills an empty page doc once and leaves a page with content alone", () => {
    const doc = new Y.Doc();
    expect(writeGettingStarted(doc)).toBe(true);
    const written = yXmlFragmentToBlocks(headlessEditor(), doc.getXmlFragment("content"));
    expect(written.some((block) => block.type === "checkListItem")).toBe(true);
    expect(writeGettingStarted(doc)).toBe(false);
  });
});
