import * as Y from "yjs";
import {
  DatabaseSettings,
  DatabaseView,
  PropertyDefinition,
  RowAssignment,
  optionColors,
  type PropertyType,
  type SelectOption,
  type ViewFilter,
  type ViewSort,
} from "./schema";
import { rankBetween, sortByRank } from "./order";
import { copyMapInto } from "./yjs-copy";

// The core tsconfig has neither DOM nor Node typings; every supported runtime provides this global.
declare const crypto: { randomUUID(): string };

// A database lives in its own Y.Doc. Properties, views and rows are nested Y.Maps so
// concurrent edits to different fields merge. Arrays (options, hiddenProperties) are
// plain JSON and replaced as a whole.
type EntryMap = Y.Map<unknown>;

export type RowData = { rank: string; values: Record<string, unknown> };

/**
 * The signed-in user writing a value, for person properties: when a person value gains
 * someone, `assignedBy[propertyId]` records `{ by, at }` in the same transaction.
 */
export type ValueWriter = { by: string; at: number };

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

const databaseSeedLabels = {
  status: "Status",
  todo: "To do",
  inProgress: "In progress",
  done: "Done",
  priority: "Priority",
  high: "High",
  medium: "Medium",
  low: "Low",
  tags: "Tags",
  due: "Due",
  board: "Board",
  table: "Table",
};

/** Seeds a new database doc. Does nothing when the doc already has a property or a view. */
export function initDatabase(
  doc: Y.Doc,
  opts: { template: "kanban" | "empty"; labels?: Partial<typeof databaseSeedLabels> },
): void {
  if (propertiesMap(doc).size > 0 || viewsMap(doc).size > 0) return;
  const labels = { ...databaseSeedLabels, ...opts.labels };
  doc.transact(() => {
    if (opts.template === "kanban") {
      const status = addProperty(doc, { name: labels.status, type: "status" });
      addOption(doc, status, { name: labels.todo, color: "gray" });
      addOption(doc, status, { name: labels.inProgress, color: "blue" });
      const done = addOption(doc, status, { name: labels.done, color: "green" });
      updateOption(doc, status, done, { complete: true });
      const priority = addProperty(doc, { name: labels.priority, type: "select" });
      addOption(doc, priority, { name: labels.high, color: "red" });
      addOption(doc, priority, { name: labels.medium, color: "yellow" });
      addOption(doc, priority, { name: labels.low, color: "green" });
      addProperty(doc, { name: labels.tags, type: "multiSelect" });
      const due = addProperty(doc, { name: labels.due, type: "date" });
      if (readDatabaseSettings(doc).dueProperty === undefined) setDueProperty(doc, due);
      addView(doc, { name: labels.board, type: "board", groupBy: status });
    }
    addView(doc, { name: labels.table, type: "table" });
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

/** A copy of an entry's fields that outlives it. Unknown fields and nested shared types are kept. */
function detachedCopy(entry: EntryMap): EntryMap {
  // Shared types can only be read inside a doc, so the copy gets a doc of its own.
  const copy = new Y.Doc().getMap<unknown>("entry");
  copyMapInto(entry, copy);
  return copy;
}

/** Puts a copied entry back under its id, unless something holds that id again. */
function restoreEntry(map: Y.Map<EntryMap>, id: string, fields: EntryMap): boolean {
  if (map.has(id)) return false;
  const entry: EntryMap = new Y.Map<unknown>();
  map.set(id, entry);
  copyMapInto(fields, entry);
  return true;
}

/** What `removeProperty` took away, for `restoreProperty`. */
export type RemovedProperty = {
  id: string;
  fields: Y.Map<unknown>;
  wasDue: boolean;
  /** Views that grouped by the property. */
  groupedViews: string[];
  /** Views that hid the property. */
  hiddenIn: string[];
};

/**
 * Removes a property and every reference to it from views. Row values are left as is.
 * Returns what `restoreProperty` needs to bring it back, or null when there was none.
 */
export function removeProperty(doc: Y.Doc, id: string): RemovedProperty | null {
  const property = propertiesMap(doc).get(id);
  const removed: RemovedProperty | null = property
    ? { id, fields: detachedCopy(property), wasDue: false, groupedViews: [], hiddenIn: [] }
    : null;
  doc.transact(() => {
    propertiesMap(doc).delete(id);
    if (settingsMap(doc).get("dueProperty") === id) {
      settingsMap(doc).delete("dueProperty");
      if (removed) removed.wasDue = true;
    }
    viewsMap(doc).forEach((view, viewId) => {
      if (view.get("groupBy") === id) {
        view.set("groupBy", null);
        removed?.groupedViews.push(viewId);
      }
      const hidden = view.get("hiddenProperties");
      if (Array.isArray(hidden) && hidden.includes(id)) {
        view.set(
          "hiddenProperties",
          hidden.filter((h) => h !== id),
        );
        removed?.hiddenIn.push(viewId);
      }
    });
  });
  return removed;
}

/**
 * Reverses one `removeProperty`. References come back only where nothing took their place
 * since: a view grouped by another property, or a newly chosen due date, stays.
 */
export function restoreProperty(doc: Y.Doc, removed: RemovedProperty): void {
  doc.transact(() => {
    if (!restoreEntry(propertiesMap(doc), removed.id, removed.fields)) return;
    const settings = settingsMap(doc);
    if (removed.wasDue && !settings.has("dueProperty")) settings.set("dueProperty", removed.id);
    for (const viewId of removed.groupedViews) {
      const view = viewsMap(doc).get(viewId);
      if (view && view.get("groupBy") === null) view.set("groupBy", removed.id);
    }
    for (const viewId of removed.hiddenIn) {
      const view = viewsMap(doc).get(viewId);
      if (!view) continue;
      const raw = view.get("hiddenProperties");
      const hidden: unknown[] = Array.isArray(raw) ? raw : [];
      if (!hidden.includes(removed.id)) view.set("hiddenProperties", [...hidden, removed.id]);
    }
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
  input: { id?: string; name: string; color?: string },
): string {
  const id = input.id ?? crypto.randomUUID();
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

/** What `removeOption` took away, for `restoreOption`. Values are as they were stored. */
export type RemovedOption = {
  propertyId: string;
  option: SelectOption;
  /** Position in the stored array; it orders options without a rank. */
  index: number;
  rows: { rowId: string; before: unknown; after: unknown }[];
  filters: { viewId: string; filterId: unknown; before: unknown[]; after: unknown[] }[];
};

/**
 * Removes an option. Row values that used it move to `moveTo` (another option of the
 * same property) or are cleared, and view filters stop referring to it. Returns what
 * `restoreOption` needs to bring it back, or null when there was none.
 */
export function removeOption(
  doc: Y.Doc,
  propertyId: string,
  optionId: string,
  opts: { moveTo?: string | null } = {},
): RemovedOption | null {
  let removed: RemovedOption | null = null;
  doc.transact(() => {
    const property = requireEntry(propertiesMap(doc), propertyId, "Property");
    const options = readOptions(property);
    const moveTo =
      opts.moveTo && opts.moveTo !== optionId && options.some((option) => option.id === opts.moveTo)
        ? opts.moveTo
        : null;
    const rows: RemovedOption["rows"] = [];
    const changedFilters: RemovedOption["filters"] = [];
    const index = options.findIndex((option) => option.id === optionId);
    const option = options[index];
    if (option) removed = { propertyId, option, index, rows, filters: changedFilters };
    property.set(
      "options",
      options.filter((option) => option.id !== optionId),
    );
    rowsMap(doc).forEach((row, rowId) => {
      const values = row.get("values");
      if (!(values instanceof Y.Map)) return;
      const value: unknown = values.get(propertyId);
      if (value === optionId) {
        if (moveTo) values.set(propertyId, moveTo);
        else values.delete(propertyId);
        rows.push({ rowId, before: value, after: moveTo ?? undefined });
      } else if (Array.isArray(value) && value.includes(optionId)) {
        const next: unknown[] = moveTo
          ? [...new Set(value.map((v: unknown) => (v === optionId ? moveTo : v)))]
          : value.filter((v: unknown) => v !== optionId);
        values.set(propertyId, next);
        rows.push({ rowId, before: value, after: next });
      }
    });
    viewsMap(doc).forEach((view, viewId) => {
      const filters = view.get("filters");
      if (!Array.isArray(filters)) return;
      let changed = false;
      const next = filters.map((filter: unknown) => {
        if (typeof filter !== "object" || filter === null) return filter;
        const { id, propertyId: target, value } = filter as { id?: unknown; propertyId?: unknown; value?: unknown };
        if (target !== propertyId || !Array.isArray(value) || !value.includes(optionId)) return filter;
        changed = true;
        const rest: unknown[] = value.filter((v: unknown) => v !== optionId);
        changedFilters.push({ viewId, filterId: id, before: value, after: rest });
        return { ...filter, value: rest };
      });
      if (changed) view.set("filters", next);
    });
  });
  return removed;
}

/**
 * `current` with a removal reversed. Single values must still be what the removal left
 * behind. Lists keep what was added or taken out since, but one that was cleared, or lost
 * the option the removal moved it to, was given a new value. Undefined: leave as is.
 */
function reverseRemoval(before: unknown, after: unknown, current: unknown): unknown {
  if (!Array.isArray(before) || !Array.isArray(after)) return current === after ? before : undefined;
  if (!Array.isArray(current)) return undefined;
  const has = (list: unknown[], v: unknown) => list.includes(v);
  if (after.some((v: unknown) => !has(before, v) && !has(current, v))) return undefined;
  const kept = before.filter((v: unknown) => !has(after, v) || has(current, v));
  return [...new Set<unknown>([...kept, ...current.filter((v: unknown) => !has(after, v))])];
}

/**
 * Reverses one `removeOption`: the option, and the row values and view filters that used
 * it, except the ones changed since.
 */
export function restoreOption(doc: Y.Doc, removed: RemovedOption): void {
  const { propertyId, option } = removed;
  doc.transact(() => {
    const property = propertiesMap(doc).get(propertyId);
    if (!property) return;
    const options = [...readOptions(property)];
    if (options.some((o) => o.id === option.id)) return;
    options.splice(removed.index, 0, option);
    property.set("options", sortOptions(options));

    for (const { rowId, before, after } of removed.rows) {
      const values = rowsMap(doc).get(rowId)?.get("values");
      if (!(values instanceof Y.Map)) continue;
      const value = reverseRemoval(before, after, values.get(propertyId));
      if (value !== undefined) values.set(propertyId, value);
    }

    for (const viewId of new Set(removed.filters.map((f) => f.viewId))) {
      const view = viewsMap(doc).get(viewId);
      const filters = view?.get("filters");
      if (!view || !Array.isArray(filters)) continue;
      view.set(
        "filters",
        filters.map((filter: unknown) => {
          if (typeof filter !== "object" || filter === null) return filter;
          const current = filter as { id?: unknown; propertyId?: unknown; value?: unknown };
          const change = removed.filters.find((f) => f.viewId === viewId && f.filterId === current.id);
          if (!change || current.propertyId !== propertyId) return filter;
          const value = reverseRemoval(change.before, change.after, current.value);
          return value === undefined ? filter : { ...filter, value };
        }),
      );
    }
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

/** What `removeView` took away, for `restoreView`. */
export type RemovedView = { id: string; fields: Y.Map<unknown> };

/** Removes a view. Returns what `restoreView` needs to bring it back, or null when there was none. */
export function removeView(doc: Y.Doc, id: string): RemovedView | null {
  const view = viewsMap(doc).get(id);
  if (!view) return null;
  const removed = { id, fields: detachedCopy(view) };
  doc.transact(() => {
    viewsMap(doc).delete(id);
  });
  return removed;
}

/** Reverses one `removeView`. */
export function restoreView(doc: Y.Doc, removed: RemovedView): void {
  doc.transact(() => {
    restoreEntry(viewsMap(doc), removed.id, removed.fields);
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

function personIds(raw: unknown): Set<string> {
  return new Set(Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : []);
}

/**
 * Keeps the row's `assignedBy` entry of a person property in step with a value change:
 * clearing the value removes the entry; gaining someone records the writer (when known).
 * Removals alone leave it as is. Call before the value itself is written.
 */
function trackAssignment(
  doc: Y.Doc,
  row: EntryMap,
  propertyId: string,
  value: unknown,
  writer: ValueWriter | undefined,
): void {
  if (propertiesMap(doc).get(propertyId)?.get("type") !== "person") return;
  const next = personIds(value);
  const existing = row.get("assignedBy");
  if (next.size === 0) {
    if (existing instanceof Y.Map) existing.delete(propertyId);
    return;
  }
  if (!writer) return;
  const previous = personIds(rowValues(row).get(propertyId));
  if (![...next].some((id) => !previous.has(id))) return;
  let assignedBy: Y.Map<unknown>;
  if (existing instanceof Y.Map) {
    assignedBy = existing as Y.Map<unknown>;
  } else {
    assignedBy = new Y.Map<unknown>();
    row.set("assignedBy", assignedBy);
  }
  assignedBy.set(propertyId, { by: writer.by, at: writer.at });
}

function applyValue(
  doc: Y.Doc,
  row: EntryMap,
  propertyId: string,
  value: unknown,
  writer: ValueWriter | undefined,
): void {
  trackAssignment(doc, row, propertyId, value, writer);
  const values = rowValues(row);
  if (value === undefined) values.delete(propertyId);
  else values.set(propertyId, value);
}

/**
 * Sets one cell value. `undefined` deletes it. Creates the row entry when missing. For a
 * person property, `writer` records who assigned when the value gains someone.
 */
export function setValue(
  doc: Y.Doc,
  rowId: string,
  propertyId: string,
  value: unknown,
  writer?: ValueWriter,
): void {
  doc.transact(() => {
    applyValue(doc, ensureRowIn(doc, rowId), propertyId, value, writer);
  });
}

/**
 * Places a row between two neighbours (for example the cards above and below in a board
 * column) and applies `values` in the same transaction. With no neighbours the row goes
 * after the last row overall. `writer` is passed on as in `setValue`.
 */
export function moveRow(
  doc: Y.Doc,
  rowId: string,
  target: {
    afterId?: string | null;
    beforeId?: string | null;
    values?: Record<string, unknown>;
  },
  writer?: ValueWriter,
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
      for (const [propertyId, value] of Object.entries(target.values)) {
        applyValue(doc, row, propertyId, value, writer);
      }
    }
  });
}

export type RowAssignmentEntry = { rowId: string; propertyId: string; by: string; at: number };

/**
 * Person values that list `userId` and have an `assignedBy` entry, one per row and person
 * property, including ones the user wrote themselves. Values written without an entry
 * (older clients, signed-out edits) are left out. Sorted by time, then row and property id.
 */
export function assignedRows(doc: Y.Doc, userId: string): RowAssignmentEntry[] {
  const people = readProperties(doc).filter((p) => p.type === "person");
  if (people.length === 0) return [];
  const result: RowAssignmentEntry[] = [];
  rowsMap(doc).forEach((row, rowId) => {
    if (typeof row.get("rank") !== "string") return;
    const assignedBy = row.get("assignedBy");
    if (!(assignedBy instanceof Y.Map)) return;
    const values = row.get("values");
    if (!(values instanceof Y.Map)) return;
    for (const property of people) {
      const ids = readValue(property, values.get(property.id));
      if (!Array.isArray(ids) || !ids.includes(userId)) continue;
      const parsed = RowAssignment.safeParse(assignedBy.get(property.id));
      if (!parsed.success) continue;
      result.push({ rowId, propertyId: property.id, by: parsed.data.by, at: parsed.data.at });
    }
  });
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return result.sort((a, b) => a.at - b.at || cmp(a.rowId, b.rowId) || cmp(a.propertyId, b.propertyId));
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
