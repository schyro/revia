import { beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { addProperty, addView, createPage, updateView } from "@revia/core";

const workspace = vi.hoisted(() => ({ doc: null as unknown as Y.Doc }));
vi.mock("./docs", () => ({ acquireDoc: vi.fn(), syncTarget: () => null, useDoc: vi.fn() }));
vi.mock("./workspace", () => ({
  get workspaceDoc() {
    return workspace.doc;
  },
  usePages: vi.fn(),
}));
vi.mock("./session", () => ({ currentUserId: () => "local" }));
vi.mock("./undo", () => ({ undoableRows: (_id: string, _doc: Y.Doc, fn: () => unknown) => fn() }));
vi.mock("./i18n", () => ({ translate: (key: string) => key }));

import { createRowInView, filterPrefill, queryViewRows, readViewRows } from "./database";
import { readViews, readProperties } from "@revia/core";

function fixture() {
  workspace.doc = new Y.Doc();
  const databaseId = createPage(workspace.doc, { kind: "database", parentId: null, createdBy: "local" });
  const doc = new Y.Doc();
  const priority = addProperty(doc, { name: "Priority", type: "number" });
  const viewId = addView(doc, { name: "Table", type: "table" });
  updateView(doc, viewId, { filters: [{ id: "f1", propertyId: priority, op: "gt", value: 5 }] });
  return { databaseId, doc, view: readViews(doc)[0]!, properties: readProperties(doc) };
}

describe("creating a row in a filtered view", () => {
  beforeEach(() => vi.clearAllMocks());

  it("the prefill cannot satisfy a number filter, so the new row is outside the view", () => {
    const { databaseId, doc, view, properties } = fixture();
    expect(filterPrefill(view, properties)).toEqual({});
    const id = createRowInView(databaseId, doc, view, properties, {}).id;
    const rows = readViewRows(databaseId, doc);
    expect(rows.map((r) => r.page.id)).toContain(id);
    expect(queryViewRows(rows, properties, view).map((r) => r.page.id)).not.toContain(id);
  });

  it("reports a row hidden by the filter as outside the view", () => {
    const { databaseId, doc, view, properties } = fixture();
    expect(createRowInView(databaseId, doc, view, properties, {}).outsideView).toBe(true);
  });

  it("reports a row that matches the view as inside it", () => {
    const { databaseId, doc, view, properties } = fixture();
    const open = { ...view, filters: [] };
    expect(createRowInView(databaseId, doc, open, properties, {}).outsideView).toBe(false);
  });
});
