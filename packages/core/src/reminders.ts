import type * as Y from "yjs";
import type { DatabaseSettings, PropertyDefinition } from "./schema";
import { readDatabaseSettings, readProperties, readRows, readValue } from "./database";

/**
 * The date property used for due-date reminders, or null when there is none or
 * reminders are off (`dueProperty: null`). An explicit id that no longer exists or is not
 * a date property falls back to the default rule: a date property named "Due"
 * (case-insensitive), else the first date property. `properties` must be in rank order.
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
  return dates.find((p) => p.name.trim().toLowerCase() === "due") ?? dates[0] ?? null;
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

/**
 * Rows assigned to `userId` (listed in any person property) that have a valid date in the
 * database's due property and are not complete. Sorted by date, then row id.
 */
export function assignedDueRows(doc: Y.Doc, userId: string): { rowId: string; date: string }[] {
  const properties = readProperties(doc);
  const due = resolveDueProperty(properties, readDatabaseSettings(doc));
  if (!due) return [];
  const people = properties.filter((p) => p.type === "person");
  if (people.length === 0) return [];
  const result: { rowId: string; date: string }[] = [];
  for (const [rowId, row] of readRows(doc)) {
    const assigned = people.some((p) => {
      const value = readValue(p, row.values[p.id]);
      return Array.isArray(value) && value.includes(userId);
    });
    if (!assigned) continue;
    const date = readValue(due, row.values[due.id]);
    if (!isValidDate(date) || isRowComplete(properties, row.values)) continue;
    result.push({ rowId, date });
  }
  return result.sort((a, b) =>
    a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.rowId < b.rowId ? -1 : a.rowId > b.rowId ? 1 : 0,
  );
}
