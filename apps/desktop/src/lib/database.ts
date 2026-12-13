import { useEffect, useState } from "react";
import type * as Y from "yjs";
import {
  createPage,
  docName,
  initDatabase,
  moveRow,
  observeDatabase,
  readProperties,
  readRows,
  queryRows,
  readValue,
  readViews,
  setValue,
  trashPage,
  updatePage,
  type DatabaseView,
  type PageMeta,
  type PropertyDefinition,
  type RowData,
  type ValueWriter,
} from "@revia/core";
import { acquireDoc, syncTarget, useDoc } from "./docs";
import { usePages, workspaceDoc } from "./workspace";
import { currentUserId } from "./session";
import { undoableRows } from "./undo";
import { translate } from "./i18n";

export type DatabaseState = {
  properties: PropertyDefinition[];
  views: DatabaseView[];
  rows: Map<string, RowData>;
};

export type Row = { page: PageMeta; rank: string; values: Record<string, unknown> };

function read(doc: Y.Doc): DatabaseState {
  return { properties: readProperties(doc), views: readViews(doc), rows: readRows(doc) };
}

/** The Yjs doc holding a database's schema, views and row values. Null until loaded. */
export function useDatabaseDoc(databaseId: string): Y.Doc | null {
  return useDoc(docName.database(databaseId))?.doc ?? null;
}

/** Live snapshot of a database doc. */
export function useDatabaseState(doc: Y.Doc | null): DatabaseState | null {
  const [state, setState] = useState<{ doc: Y.Doc; value: DatabaseState } | null>(null);

  useEffect(() => {
    if (!doc) return;
    setState({ doc, value: read(doc) });
    return observeDatabase(doc, () => setState({ doc, value: read(doc) }));
  }, [doc]);

  return state && state.doc === doc ? state.value : null;
}

/** Rows of a database: its non-archived child pages joined with their values, in rank order. */
export function useRows(databaseId: string, state: DatabaseState | null): Row[] {
  const pages = usePages();
  const rows: Row[] = pages
    .filter((page) => page.parentId === databaseId && !page.archived && !page.isTemplate)
    .map((page) => {
      const data = state?.rows.get(page.id);
      // Rows without an entry yet (created on another device) sort after ranked rows.
      return { page, rank: data?.rank ?? "~", values: data?.values ?? {} };
    });
  return rows.sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : a.page.id < b.page.id ? -1 : 1));
}

function localDateKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Signed-in user id, or null for the local (signed-out) user. */
function signedInUserId(): string | null {
  const id = currentUserId();
  return id === "local" ? null : id;
}

/** Applies the view's filters and sorts to rows for the signed-in user and the local date. */
export function queryViewRows(rows: Row[], properties: PropertyDefinition[], view: DatabaseView): Row[] {
  const wrapped = rows.map((row) => ({ ...row, id: row.page.id, title: row.page.title }));
  return queryRows(wrapped, properties, view, { userId: signedInUserId(), today: localDateKey() });
}

/**
 * Values that make a newly created row match the view's filters where a condition pins a
 * simple value (a single select option, a person, a checked box, multi-select ids).
 */
export function filterPrefill(view: DatabaseView, properties: PropertyDefinition[]): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  const userId = signedInUserId();
  for (const filter of view.filters) {
    const property = properties.find((p) => p.id === filter.propertyId);
    if (!property || property.id in values) continue;
    const ids = Array.isArray(filter.value) ? filter.value.filter((v): v is string => typeof v === "string") : [];
    switch (property.type) {
      case "select":
      case "status":
        if (filter.op === "isAnyOf" && ids.length === 1 && readValue(property, ids[0]) !== undefined) {
          values[property.id] = ids[0];
        }
        break;
      case "multiSelect": {
        if (filter.op !== "hasAnyOf" && filter.op !== "hasAllOf") break;
        const valid = readValue(property, ids);
        if (valid) values[property.id] = valid;
        break;
      }
      case "person": {
        if (filter.op !== "hasAnyOf") break;
        const resolved = ids.map((id) => (id === "me" ? userId : id)).filter((id): id is string => id !== null);
        if (resolved.length > 0) values[property.id] = [resolved[0]];
        break;
      }
      case "checkbox":
        if (filter.op === "isChecked") values[property.id] = true;
        break;
    }
  }
  return values;
}

/** Seeds editable names in the language selected when the database is initialized. */
export function initializeDatabase(doc: Y.Doc, template: "kanban" | "empty"): void {
  const labels = {
    status: translate("database.propertyType.status"),
    todo: translate("database.seed.statusTodo"),
    inProgress: translate("database.seed.statusInProgress"),
    done: translate("database.seed.statusDone"),
    priority: translate("database.seed.priority"),
    high: translate("database.seed.priorityHigh"),
    medium: translate("database.seed.priorityMedium"),
    low: translate("database.seed.priorityLow"),
    tags: translate("database.seed.tags"),
    due: translate("database.seed.due"),
    board: translate("database.board.title"),
    table: translate("database.table.title"),
  };
  initDatabase(doc, { template, labels });
}

/** Creates a database page with its initial views. Returns its id. */
export function createDatabase(template: "kanban" | "empty" = "kanban"): string {
  const id = createPage(workspaceDoc, { parentId: null, kind: "database", createdBy: currentUserId() });
  const { doc, ready, release } = acquireDoc(docName.database(id));
  void ready.then(() => {
    initializeDatabase(doc, template);
    release();
  });
  return id;
}

/**
 * The signed-in teamspace user as the writer of a value change, so person values record
 * who assigned (ADR 0010). Undefined outside a signed-in teamspace.
 */
export function valueWriter(): ValueWriter | undefined {
  const user = syncTarget()?.user;
  return user ? { by: String(user.id), at: Date.now() } : undefined;
}

/** Creates a row page placed between the given rows, with initial values. Returns its id. */
export function createRow(
  databaseId: string,
  doc: Y.Doc,
  target: { afterId?: string | null; beforeId?: string | null; values?: Record<string, unknown> } = {},
): string {
  const id = createPage(workspaceDoc, { parentId: databaseId, kind: "page", createdBy: currentUserId() });
  moveRow(doc, id, target, valueWriter());
  return id;
}

/** Hides a row from its database's views (undoable). */
export function archiveRow(databaseId: string, doc: Y.Doc, rowId: string): void {
  undoableRows(databaseId, doc, () => updatePage(workspaceDoc, rowId, { archived: true }));
}

/*
 * Bulk actions on several rows. Each is one entry in the database's undo history, so it
 * must not call helpers that record their own entry (`archiveRow`, `moveToTrash`).
 */

/** Sets one property on each row to what `next` returns for it; `undefined` clears. */
export function setRowsValue(
  databaseId: string,
  doc: Y.Doc,
  rows: Row[],
  propertyId: string,
  next: (current: unknown) => unknown,
): void {
  const writer = valueWriter();
  undoableRows(databaseId, doc, () => {
    for (const row of rows) {
      const current = row.values[propertyId];
      const value = next(current);
      // Rows that already hold the value are left alone.
      if (JSON.stringify(value) !== JSON.stringify(current)) setValue(doc, row.page.id, propertyId, value, writer);
    }
  });
}

export function archiveRows(databaseId: string, doc: Y.Doc, rowIds: string[]): void {
  undoableRows(databaseId, doc, () => {
    for (const id of rowIds) updatePage(workspaceDoc, id, { archived: true });
  });
}

export function trashRows(databaseId: string, doc: Y.Doc, rowIds: string[]): void {
  const opts = { by: currentUserId(), at: Date.now() };
  undoableRows(databaseId, doc, () => {
    for (const id of rowIds) trashPage(workspaceDoc, id, opts);
  });
}
