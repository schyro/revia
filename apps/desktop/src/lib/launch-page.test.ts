import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { createPage, readPages, updatePage } from "@revia/core";
import { launchTarget } from "./launch-page";

describe("launchTarget", () => {
  const doc = new Y.Doc();
  const open = createPage(doc, { title: "Open", parentId: null, kind: "page", createdBy: "1" });
  const archived = createPage(doc, { title: "Archived", parentId: null, kind: "page", createdBy: "1" });
  updatePage(doc, archived, { archived: true });
  const pages = readPages(doc);

  it("returns to an existing page or a fixed place", () => {
    expect(launchTarget(`/p/${open}`, pages)).toBe(`/p/${open}`);
    expect(launchTarget("/tasks", pages)).toBe("/tasks");
  });

  it("starts on Home when there is nothing to return to", () => {
    expect(launchTarget(null, pages)).toBeNull();
    expect(launchTarget("/", pages)).toBeNull();
    expect(launchTarget("/p/gone", pages)).toBeNull();
    expect(launchTarget(`/p/${archived}`, pages)).toBeNull();
    expect(launchTarget("https://example.com", pages)).toBeNull();
  });
});
