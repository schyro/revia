import * as Y from "yjs";
import {
  DatabaseSettings,
  DatabaseView,
  PropertyDefinition,
  optionColors,
  type PropertyType,
  type SelectOption,
  type ViewFilter,
  type ViewSort,
} from "./schema";
import { rankBetween, sortByRank } from "./order";

// The core tsconfig has neither DOM nor Node typings; every supported runtime provides this global.
declare const crypto: { randomUUID(): string };

// A database lives in its own Y.Doc. Properties, views and rows are nested Y.Maps so
// concurrent edits to different fields merge. Arrays (options, hiddenProperties) are
// plain JSON and replaced as a whole.
type EntryMap = Y.Map<unknown>;

export type RowData = { rank: string; values: Record<string, unknown> };

const selectLike: readonly PropertyType[] = ["select", "multiSelect", "status"];

function propertiesMap(doc: Y.Doc): Y.Map<EntryMap> {
  return doc.getMap<EntryMap>("properties");
}

function viewsMap(doc: Y.Doc): Y.Map<EntryMap> {
  return doc.getMap<EntryMap>("views");
}

function settingsMap(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap<unknown>("settings");
}

function rowsMap(doc: Y.Doc): Y.Map<EntryMap> {
  return doc.getMap<EntryMap>("rows");
}

function requireEntry(map: Y.Map<EntryMap>, id: string, what: string): EntryMap {
  const entry = map.get(id);
  if (!entry) throw new Error(`${what} not found: ${id}`);
  return entry;
}

function newEntry(map: Y.Map<EntryMap>, id: string): EntryMap {
  const entry: EntryMap = new Y.Map<unknown>();
  map.set(id, entry);
  entry.set("id", id);
  return entry;
}

function rowValues(row: EntryMap): Y.Map<unknown> {
  const existing = row.get("values");
  if (existing instanceof Y.Map) return existing as Y.Map<unknown>;
  const values = new Y.Map<unknown>();
  row.set("values", values);
  return values;
}

/** Picks a rank among `items` (already sorted, without the item being placed). */
function rankAmong(
  items: readonly { id: string; rank: string }[],
  beforeId?: string | null,
  afterId?: string | null,
): string {
  if (afterId) {
    const index = items.findIndex((p) => p.id === afterId);
    if (index >= 0) {
      return rankBetween(items[index]?.rank ?? null, items[index + 1]?.rank ?? null);
    }
  }
  if (beforeId) {
    const index = items.findIndex((p) => p.id === beforeId);
    if (index >= 0) {
      return rankBetween(items[index - 1]?.rank ?? null, items[index]?.rank ?? null);
    }
  }
  return rankBetween(items[items.length - 1]?.rank ?? null, null);
}

function lastRowRank(doc: Y.Doc, excludeId?: string): string | null {
  let last: string | null = null;
  rowsMap(doc).forEach((row, id) => {
    const rank = row.get("rank");
    if (id === excludeId || typeof rank !== "string") return;
    if (last === null || rank > last) last = rank;
  });
  return last;
}

// ---------------------------------------------------------------------------
// Initialisation

/** Seeds a new database doc. Does nothing when the doc already has a property or a view. */
export function initDatabase(doc: Y.Doc, opts: { template: "kanban" | "empty" }): void {
  if (propertiesMap(doc).size > 0 || viewsMap(doc).size > 0) return;
  doc.transact(() => {
    if (opts.template === "kanban") {
      const status = addProperty(doc, { name: "Status", type: "status" });
      addOption(doc, status, { name: "To do", color: "gray" });
      addOption(doc, status, { name: "In progress", color: "blue" });
      const done = addOption(doc, status, { name: "Done", color: "green" });
      updateOption(doc, status, done, { complete: true });
      const priority = addProperty(doc, { name: "Priority", type: "select" });
      addOption(doc, priority, { name: "High", color: "red" });
      addOption(doc, priority, { name: "Medium", color: "yellow" });
      addOption(doc, priority, { name: "Low", color: "green" });
      addProperty(doc, { name: "Tags", type: "multiSelect" });
      addProperty(doc, { name: "Due", type: "date" });
      addView(doc, { name: "Board", type: "board", groupBy: status });
      addView(doc, { name: "Table", type: "table" });
    } else {
      addView(doc, { name: "Table", type: "table" });
    }
  });
}

// ---------------------------------------------------------------------------
// Properties

/** Reads every property in rank order, skipping entries that fail validation. */
export function readProperties(doc: Y.Doc): PropertyDefinition[] {
  const result: PropertyDefinition[] = [];
  propertiesMap(doc).forEach((property) => {
    const parsed = PropertyDefinition.safeParse(property.toJSON());
    if (!parsed.success) return;
    const { options } = parsed.data;
    result.push(options ? { ...parsed.data, options: sortOptions(options) } : parsed.data);
  });
  return sortByRank(result);
}

export function addProperty(
  doc: Y.Doc,
  input: { name: string; type: PropertyType; afterId?: string | null },
): string {
  const id = crypto.randomUUID();
  doc.transact(() => {
    const siblings = readProperties(doc);
    const property = newEntry(propertiesMap(doc), id);
    property.set("name", input.name);
    property.set("type", input.type);
    property.set("rank", rankAmong(siblings, null, input.afterId));
    if (selectLike.includes(input.type)) property.set("options", []);
  });
  return id;
}

export function updateProperty(
  doc: Y.Doc,
  id: string,
  patch: { name?: string; type?: PropertyType },
): void {
  doc.transact(() => {
    const property = requireEntry(propertiesMap(doc), id, "Property");
    if (patch.name !== undefined) property.set("name", patch.name);
    if (patch.type !== undefined) {
      property.set("type", patch.type);
      if (selectLike.includes(patch.type) && !Array.isArray(property.get("options"))) {
        property.set("options", []);
      }
    }
  });
}

/** Removes a property and every reference to it from views. Row values are left as is. */
export function removeProperty(doc: Y.Doc, id: string): void {
  doc.transact(() => {
    propertiesMap(doc).delete(id);
    if (settingsMap(doc).get("dueProperty") === id) settingsMap(doc).delete("dueProperty");
    viewsMap(doc).forEach((view) => {
      if (view.get("groupBy") === id) view.set("groupBy", null);
      const hidden = view.get("hiddenProperties");
      if (Array.isArray(hidden) && hidden.includes(id)) {
        view.set(
          "hiddenProperties",
          hidden.filter((h) => h !== id),
        );
      }
    });
  });
}

export function moveProperty(
  doc: Y.Doc,
  id: string,
  target: { beforeId?: string | null; afterId?: string | null },
): void {
  doc.transact(() => {
    const property = requireEntry(propertiesMap(doc), id, "Property");
    const siblings = readProperties(doc).filter((p) => p.id !== id);
    property.set("rank", rankAmong(siblings, target.beforeId, target.afterId));
  });
}

// ---------------------------------------------------------------------------
// Options

function readOptions(property: EntryMap): SelectOption[] {
  const raw = property.get("options");
  return Array.isArray(raw) ? (raw as SelectOption[]) : [];
}

/**
 * Display order of options: ranked options by rank (ties by id), then options without
 * a rank in their array order. Older clients append options without a rank, so those
 * show up last, where they put them.
 */
export function sortOptions<T extends { id: string; rank?: string | undefined }>(options: readonly T[]): T[] {
  const ranked = options.filter((o): o is T & { rank: string } => typeof o.rank === "string");
  return [...sortByRank(ranked), ...options.filter((o) => typeof o.rank !== "string")];
}

/**
 * Options in display order, every one with a rank. Writers store this so the array
 * order (which older clients show) matches the rank order.
 */
function rankedOptions(property: EntryMap): (SelectOption & { rank: string })[] {
  let last: string | null = null;
  return sortOptions(readOptions(property)).map((option) => {
    const rank = typeof option.rank === "string" ? option.rank : rankBetween(last, null);
    last = rank;
    return { ...option, rank };
  });
}

export function addOption(
  doc: Y.Doc,
  propertyId: string,
  input: { name: string; color?: string },
): string {
  const id = crypto.randomUUID();
  doc.transact(() => {
    const property = requireEntry(propertiesMap(doc), propertyId, "Property");
    const options = rankedOptions(property);
    const color = input.color ?? optionColors[options.length % optionColors.length] ?? "gray";
    const rank = rankBetween(options[options.length - 1]?.rank ?? null, null);
    property.set("options", [...options, { id, name: input.name, color, rank }]);
  });
  return id;
}

export function updateOption(
  doc: Y.Doc,
  propertyId: string,
  optionId: string,
  patch: { name?: string; color?: string; complete?: boolean },
): void {
  doc.transact(() => {
    const property = requireEntry(propertiesMap(doc), propertyId, "Property");
    property.set(
      "options",
      readOptions(property).map((option) =>
        option.id === optionId
          ? {
              ...option,
              ...(patch.name !== undefined ? { name: patch.name } : {}),
              ...(patch.color !== undefined ? { color: patch.color } : {}),
              ...(patch.complete !== undefined ? { complete: patch.complete } : {}),
            }
          : option,
      ),
    );
  });
}

/** Places an option between two neighbours in display order (for example board columns). */
export function moveOption(
  doc: Y.Doc,
  propertyId: string,
  optionId: string,
  target: { beforeId?: string | null; afterId?: string | null },
): void {
  doc.transact(() => {
    const property = requireEntry(propertiesMap(doc), propertyId, "Property");
    const options = rankedOptions(property);
    const moving = options.find((option) => option.id === optionId);
    if (!moving) throw new Error(`Option not found: ${optionId}`);
    const others = options.filter((option) => option.id !== optionId);
    const moved = { ...moving, rank: rankAmong(others, target.beforeId, target.afterId) };
    property.set("options", sortOptions([...others, moved]));
  });
}

/**
 * Removes an option. Row values that used it move to `moveTo` (another option of the
 * same property) or are cleared, and view filters stop referring to it.
 */
export function removeOption(
  doc: Y.Doc,
  propertyId: string,
  optionId: string,
  opts: { moveTo?: string | null } = {},
): void {
  doc.transact(() => {
    const property = requireEntry(propertiesMap(doc), propertyId, "Property");
    const options = readOptions(property);
    const moveTo =
      opts.moveTo && opts.moveTo !== optionId && options.some((option) => option.id === opts.moveTo)
        ? opts.moveTo
        : null;
    property.set(
      "options",
      options.filter((option) => option.id !== optionId),
    );
    rowsMap(doc).forEach((row) => {
      const values = row.get("values");
      if (!(values instanceof Y.Map)) return;
      const value: unknown = values.get(propertyId);
      if (value === optionId) {
        if (moveTo) values.set(propertyId, moveTo);
        else values.delete(propertyId);
      } else if (Array.isArray(value) && value.includes(optionId)) {
        const next: unknown[] = moveTo
          ? [...new Set(value.map((v: unknown) => (v === optionId ? moveTo : v)))]
          : value.filter((v: unknown) => v !== optionId);
        values.set(propertyId, next);
      }
    });
    viewsMap(doc).forEach((view) => {
      const filters = view.get("filters");
      if (!Array.isArray(filters)) return;
      let changed = false;
      const next = filters.map((filter: unknown) => {
        if (typeof filter !== "object" || filter === null) return filter;
        const { propertyId: target, value } = filter as { propertyId?: unknown; value?: unknown };
        if (target !== propertyId || !Array.isArray(value) || !value.includes(optionId)) return filter;
        changed = true;
        return { ...filter, value: value.filter((v: unknown) => v !== optionId) };
      });
      if (changed) view.set("filters", next);
    });
  });
}

/** Number of row entries whose value of the property uses the option. */
export function countOptionUses(doc: Y.Doc, propertyId: string, optionId: string): number {
  let count = 0;
  rowsMap(doc).forEach((row) => {
    const values = row.get("values");
    if (!(values instanceof Y.Map)) return;
    const value: unknown = values.get(propertyId);
    if (value === optionId || (Array.isArray(value) && value.includes(optionId))) count++;
  });
  return count;
}

// ---------------------------------------------------------------------------
// Settings

/** Reads the database-wide settings. Invalid data reads as empty settings. */
export function readDatabaseSettings(doc: Y.Doc): DatabaseSettings {
  const parsed = DatabaseSettings.safeParse(settingsMap(doc).toJSON());
  return parsed.success ? parsed.data : {};
}

/** Sets the due-date property. `null` turns reminders off for this database. */
export function setDueProperty(doc: Y.Doc, propertyId: string | null): void {
  doc.transact(() => {
    settingsMap(doc).set("dueProperty", propertyId);
  });
}

// ---------------------------------------------------------------------------
// Views

/** Reads every view in rank order, skipping entries that fail validation. */
export function readViews(doc: Y.Doc): DatabaseView[] {
  const result: DatabaseView[] = [];
  viewsMap(doc).forEach((view) => {
    const parsed = DatabaseView.safeParse(view.toJSON());
    if (parsed.success) result.push(parsed.data);
  });
  return sortByRank(result);
}

export function addView(
  doc: Y.Doc,
  input: { name: string; type: "board" | "table"; groupBy?: string | null },
): string {
  const id = crypto.randomUUID();
  doc.transact(() => {
    const views = readViews(doc);
    const view = newEntry(viewsMap(doc), id);
    view.set("name", input.name);
    view.set("type", input.type);
    view.set("rank", rankBetween(views[views.length - 1]?.rank ?? null, null));
    if (input.groupBy !== undefined) view.set("groupBy", input.groupBy);
    view.set("hiddenProperties", []);
  });
  return id;
}

export function updateView(
  doc: Y.Doc,
  id: string,
  patch: {
    name?: string;
    groupBy?: string | null;
    hiddenProperties?: string[];
    filters?: ViewFilter[];
    sorts?: ViewSort[];
  },
): void {
  doc.transact(() => {
    const view = requireEntry(viewsMap(doc), id, "View");
    if (patch.name !== undefined) view.set("name", patch.name);
    if (patch.groupBy !== undefined) view.set("groupBy", patch.groupBy);
    if (patch.hiddenProperties !== undefined) view.set("hiddenProperties", patch.hiddenProperties);
    if (patch.filters !== undefined) view.set("filters", patch.filters);
    if (patch.sorts !== undefined) view.set("sorts", patch.sorts);
  });
}

/** Copies a view (type, grouping, hidden properties, filters, sorts) right after the source. Returns the new id. */
export function duplicateView(doc: Y.Doc, id: string): string {
  const newId = crypto.randomUUID();
  doc.transact(() => {
    const views = readViews(doc);
    const index = views.findIndex((v) => v.id === id);
    const source = index >= 0 ? views[index] : undefined;
    if (!source) throw new Error(`View not found: ${id}`);
    const view = newEntry(viewsMap(doc), newId);
    view.set("name", `${source.name} copy`);
    view.set("type", source.type);
    view.set("rank", rankBetween(source.rank, views[index + 1]?.rank ?? null));
    if (source.groupBy !== undefined) view.set("groupBy", source.groupBy);
    view.set("hiddenProperties", [...source.hiddenProperties]);
    view.set("filters", source.filters.map((f) => ({ ...f })));
    view.set("sorts", source.sorts.map((s) => ({ ...s })));
  });
  return newId;
}

export function removeView(doc: Y.Doc, id: string): void {
  doc.transact(() => {
    viewsMap(doc).delete(id);
  });
}

// ---------------------------------------------------------------------------
// Rows

/** Reads every row entry. Rows without a rank are skipped. */
export function readRows(doc: Y.Doc): Map<string, RowData> {
  const result = new Map<string, RowData>();
  rowsMap(doc).forEach((row, id) => {
    const rank = row.get("rank");
    if (typeof rank !== "string") return;
    const values = row.get("values");
    result.set(id, {
      rank,
      values: values instanceof Y.Map ? (values.toJSON() as Record<string, unknown>) : {},
    });
  });
  return result;
}

function ensureRowIn(doc: Y.Doc, rowId: string): EntryMap {
  const rows = rowsMap(doc);
  const existing = rows.get(rowId);
  if (existing) return existing;
  const row: EntryMap = new Y.Map<unknown>();
  rows.set(rowId, row);
  row.set("rank", rankBetween(lastRowRank(doc, rowId), null));
  rowValues(row);
  return row;
}

/** Creates the row entry after the current last row when it does not exist yet. */
export function ensureRow(doc: Y.Doc, rowId: string): void {
  doc.transact(() => {
    ensureRowIn(doc, rowId);
  });
}

function applyValue(values: Y.Map<unknown>, propertyId: string, value: unknown): void {
  if (value === undefined) values.delete(propertyId);
  else values.set(propertyId, value);
}

/** Sets one cell value. `undefined` deletes it. Creates the row entry when missing. */
export function setValue(doc: Y.Doc, rowId: string, propertyId: string, value: unknown): void {
  doc.transact(() => {
    applyValue(rowValues(ensureRowIn(doc, rowId)), propertyId, value);
  });
}

/**
 * Places a row between two neighbours (for example the cards above and below in a board
 * column) and applies `values` in the same transaction. With no neighbours the row goes
 * after the last row overall.
 */
export function moveRow(
  doc: Y.Doc,
  rowId: string,
  target: {
    afterId?: string | null;
    beforeId?: string | null;
    values?: Record<string, unknown>;
  },
): void {
  doc.transact(() => {
    const row = ensureRowIn(doc, rowId);
    const rankOf = (id?: string | null): string | null => {
      if (!id || id === rowId) return null;
      const rank = rowsMap(doc).get(id)?.get("rank");
      return typeof rank === "string" ? rank : null;
    };
    const after = rankOf(target.afterId);
    const before = rankOf(target.beforeId);
    const rank =
      after === null && before === null
        ? rankBetween(lastRowRank(doc, rowId), null)
        : rankBetween(after, before);
    row.set("rank", rank);
    if (target.values) {
      const values = rowValues(row);
      for (const [propertyId, value] of Object.entries(target.values)) {
        applyValue(values, propertyId, value);
      }
    }
  });
}

export function removeRow(doc: Y.Doc, rowId: string): void {
  doc.transact(() => {
    rowsMap(doc).delete(rowId);
  });
}

// ---------------------------------------------------------------------------
// Observation and value coercion

/** Calls `cb` after any change to properties, views, rows or settings. Returns an unsubscribe function. */
export function observeDatabase(doc: Y.Doc, cb: () => void): () => void {
  const maps = [propertiesMap(doc), viewsMap(doc), rowsMap(doc), settingsMap(doc)];
  const handler = () => cb();
  for (const map of maps) map.observeDeep(handler);
  return () => {
    for (const map of maps) map.unobserveDeep(handler);
  };
}

/** Coerces a stored value to the property type, or returns undefined when it does not fit. */
export function readValue(property: PropertyDefinition, raw: unknown): unknown {
  const optionIds = new Set((property.options ?? []).map((option) => option.id));
  switch (property.type) {
    case "text":
    case "url":
      return typeof raw === "string" ? raw : undefined;
    case "number":
      return typeof raw === "number" && Number.isFinite(raw) ? raw : undefined;
    case "select":
    case "status":
      return typeof raw === "string" && optionIds.has(raw) ? raw : undefined;
    case "multiSelect": {
      if (!Array.isArray(raw)) return undefined;
      const ids = raw.filter((v): v is string => typeof v === "string" && optionIds.has(v));
      return ids.length > 0 ? ids : undefined;
    }
    case "date":
      return typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : undefined;
    case "checkbox":
      return typeof raw === "boolean" ? raw : undefined;
    case "person": {
      // GitHub numeric user ids, stored as strings.
      const ids = Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : [];
      return ids.length > 0 ? ids : undefined;
    }
  }
}
