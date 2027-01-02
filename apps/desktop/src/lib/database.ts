import { useEffect, useState } from "react";
import type * as Y from "yjs";
import {
  createPage,
  docName,
  initDatabase,
  moveRow,
  observeDatabase,
  readPages,
  readProperties,
  readRows,
  queryRows,
  readValue,
  readViews,
  removeOption,
  removeProperty,
  removeView,
  restoreFromArchive,
  restoreFromTrash,
  restoreOption,
  restoreProperty,
  restoreView,
  setValue,
  trashPage,
  updatePage,
  type DatabaseView,
  type PageMeta,
  type PropertyDefinition,
  type RowData,
  type SelectOption,
  type ValueWriter,
} from "@revia/core";
import { acquireDoc, syncTarget, useDoc } from "./docs";
import { usePages, workspaceDoc } from "./workspace";
import { currentUserId } from "./session";
import { databaseScope, undoableRows } from "./undo";
import { withUndoToast } from "./undo-toast";
import { translate, type PluralKey } from "./i18n";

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
  return joinRows(usePages(), databaseId, state?.rows);
}

function joinRows(pages: PageMeta[], databaseId: string, data: Map<string, RowData> | undefined): Row[] {
  const rows: Row[] = pages
    .filter((page) => page.parentId === databaseId && !page.archived && !page.isTemplate)
    .map((page) => {
      const entry = data?.get(page.id);
      // Rows without an entry yet (created on another device) sort after ranked rows.
      return { page, rank: entry?.rank ?? "~", values: entry?.values ?? {} };
    });
  return rows.sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : a.page.id < b.page.id ? -1 : 1));
}

/** The rows of a database as they are right now, read from the docs instead of React state. */
export function readViewRows(databaseId: string, doc: Y.Doc): Row[] {
  return joinRows(readPages(workspaceDoc), databaseId, readRows(doc));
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

/**
 * Creates a row for a view: placed per `target`, prefilled from the view's filters, undoable.
 * `outsideView` is true when the filters still hide the new row (a prefill cannot satisfy a
 * condition like `Priority > 5`), so the caller should open it instead of letting it
 * vanish from the list.
 */
export function createRowInView(
  databaseId: string,
  doc: Y.Doc,
  view: DatabaseView,
  properties: PropertyDefinition[],
  target: { afterId?: string | null; beforeId?: string | null },
): { id: string; outsideView: boolean } {
  const id = undoableRows(databaseId, doc, () =>
    createRow(databaseId, doc, { ...target, values: filterPrefill(view, properties) }),
  );
  const outsideView = !queryViewRows(readViewRows(databaseId, doc), properties, view).some((row) => row.page.id === id);
  return { id, outsideView };
}

/** Hides a row from its database's views (undoable). */
export function archiveRow(databaseId: string, doc: Y.Doc, rowId: string): void {
  archiveRows(databaseId, doc, [rowId]);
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
  removeRows(databaseId, doc, rowIds, "toast.archived", "toast.rowsArchived", (id) => updatePage(workspaceDoc, id, { archived: true }), restoreFromArchive);
}

export function trashRows(databaseId: string, doc: Y.Doc, rowIds: string[]): void {
  const opts = { by: currentUserId(), at: Date.now() };
  removeRows(databaseId, doc, rowIds, "toast.trashed", "toast.rowsTrashed", (id) => trashPage(workspaceDoc, id, opts), restoreFromTrash);
}

/** Archives or trashes rows as one history entry and offers to undo it. */
function removeRows(
  databaseId: string,
  doc: Y.Doc,
  rowIds: string[],
  one: "toast.archived" | "toast.trashed",
  many: PluralKey,
  remove: (id: string) => void,
  restore: (workspace: Y.Doc, id: string) => void,
): void {
  const each = (fn: (id: string) => void) => () => undoableRows(databaseId, doc, () => rowIds.forEach(fn));
  const only = rowIds.length === 1 ? readPages(workspaceDoc).find((page) => page.id === rowIds[0]) : undefined;
  const message =
    rowIds.length === 1
      ? translate(one, { name: only?.title || translate("common.untitled") })
      : translate(many, { count: rowIds.length });
  withUndoToast(databaseScope(databaseId), message, each(remove), each((id) => restore(workspaceDoc, id)));
}

/*
 * Deleting parts of the schema. Each is one entry in the database's undo history, with a
 * toast that offers to undo it.
 */

export function deleteProperty(databaseId: string, doc: Y.Doc, property: PropertyDefinition): void {
  removeSchema(databaseId, doc, property.name, () => removeProperty(doc, property.id), restoreProperty);
}

export function deleteView(databaseId: string, doc: Y.Doc, view: DatabaseView): void {
  removeSchema(databaseId, doc, view.name, () => removeView(doc, view.id), restoreView);
}

/** `moveTo` is the option that rows using the deleted one get instead; null clears them. */
export function deleteOption(
  databaseId: string,
  doc: Y.Doc,
  propertyId: string,
  option: SelectOption,
  moveTo: string | null = null,
): void {
  removeSchema(databaseId, doc, option.name, () => removeOption(doc, propertyId, option.id, { moveTo }), restoreOption);
}

function removeSchema<T>(
  databaseId: string,
  doc: Y.Doc,
  name: string,
  remove: () => T | null,
  restore: (doc: Y.Doc, removed: T) => void,
): void {
  let removed: T | null = null;
  const revert = () => {
    const taken = removed;
    if (taken === null) return;
    // The toast outlives the database's screen, and with it possibly the open doc.
    const current = acquireDoc(docName.database(databaseId));
    void current.ready
      .then(() => undoableRows(databaseId, current.doc, () => restore(current.doc, taken)))
      .catch((error: unknown) => console.error("Could not undo the deletion", error))
      .finally(() => current.release());
  };
  withUndoToast(
    databaseScope(databaseId),
    translate("toast.deleted", { name: name || translate("common.untitled") }),
    () => {
      removed = undoableRows(databaseId, doc, remove);
    },
    revert,
  );
}
