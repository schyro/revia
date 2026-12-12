import type * as Y from "yjs";
import type { DatabaseSettings, PropertyDefinition } from "./schema";
import { readDatabaseSettings, readProperties, readRows, readValue } from "./database";
import { foldText } from "./page-text";

/**
 * The date property used for due-date reminders, or null when there is none or
 * reminders are off (`dueProperty: null`). An explicit id that no longer exists or is not
 * a date property falls back to the first date with a stock due-date label, else the
 * first date property. Older English and Turkish boards may have no explicit id.
 * `properties` must be in rank order.
 */
export function resolveDueProperty(
  properties: PropertyDefinition[],
  settings: DatabaseSettings,
): PropertyDefinition | null {
  if (settings.dueProperty === null) return null;
  const dates = properties.filter((p) => p.type === "date");
  if (settings.dueProperty !== undefined) {
    const explicit = dates.find((p) => p.id === settings.dueProperty);
    if (explicit) return explicit;
  }
  return dates.find((p) => {
    const name = foldText(p.name.trim());
    return name === "due" || name === "son tarih";
  }) ?? dates[0] ?? null;
}

/** True when any status property of the row holds an option marked `complete`. */
export function isRowComplete(
  properties: PropertyDefinition[],
  values: Record<string, unknown>,
): boolean {
  for (const property of properties) {
    if (property.type !== "status") continue;
    const value = readValue(property, values[property.id]);
    if (typeof value !== "string") continue;
    if (property.options?.some((o) => o.id === value && o.complete === true)) return true;
  }
  return false;
}

/** True for a real calendar date in "YYYY-MM-DD" form. */
function isValidDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** A row assigned to someone that still needs work. `date` is null without a valid due date. */
export type AssignedOpenRow = { rowId: string; date: string | null };

const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Rows assigned to `userId` (listed in any person property) that are not complete, with
 * their date in the database's due property. Sorted by date (undated last), then row id.
 */
export function assignedOpenRows(doc: Y.Doc, userId: string): AssignedOpenRow[] {
  const properties = readProperties(doc);
  const people = properties.filter((p) => p.type === "person");
  if (people.length === 0) return [];
  const due = resolveDueProperty(properties, readDatabaseSettings(doc));
  const result: AssignedOpenRow[] = [];
  for (const [rowId, row] of readRows(doc)) {
    const assigned = people.some((p) => {
      const value = readValue(p, row.values[p.id]);
      return Array.isArray(value) && value.includes(userId);
    });
    if (!assigned || isRowComplete(properties, row.values)) continue;
    const date = due ? readValue(due, row.values[due.id]) : undefined;
    result.push({ rowId, date: isValidDate(date) ? date : null });
  }
  return result.sort((a, b) => {
    if (a.date === b.date) return compareIds(a.rowId, b.rowId);
    if (a.date === null) return 1;
    if (b.date === null) return -1;
    return compareIds(a.date, b.date);
  });
}

/** The open assigned rows that have a due date. Sorted by date, then row id. */
export function assignedDueRows(doc: Y.Doc, userId: string): { rowId: string; date: string }[] {
  return assignedOpenRows(doc, userId).filter((row): row is { rowId: string; date: string } => row.date !== null);
}

export type DueBucket = "overdue" | "today" | "thisWeek" | "later" | "noDate";

const BUCKETS: readonly DueBucket[] = ["overdue", "today", "thisWeek", "later", "noDate"];

/** The Sunday that ends the week (Monday to Sunday) of a "YYYY-MM-DD" date. */
function endOfWeek(today: string): string {
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + ((7 - date.getUTCDay()) % 7));
  return date.toISOString().slice(0, 10);
}

/** Which group a due date belongs to, seen from `today` (both "YYYY-MM-DD"). */
export function dueBucket(date: string | null, today: string): DueBucket {
  if (date === null) return "noDate";
  if (date < today) return "overdue";
  if (date === today) return "today";
  return date <= endOfWeek(today) ? "thisWeek" : "later";
}

/**
 * Groups tasks by due date, in display order and without empty groups. Inside a group
 * tasks are sorted by date, then title.
 */
export function groupByDue<T extends { date: string | null; title: string }>(
  tasks: readonly T[],
  today: string,
): { bucket: DueBucket; tasks: T[] }[] {
  const sorted = [...tasks].sort(
    (a, b) => compareIds(a.date ?? "", b.date ?? "") || a.title.localeCompare(b.title, undefined, { numeric: true }),
  );
  return BUCKETS.map((bucket) => ({ bucket, tasks: sorted.filter((t) => dueBucket(t.date, today) === bucket) })).filter(
    (group) => group.tasks.length > 0,
  );
}
