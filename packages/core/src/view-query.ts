import { readValue } from "./database";
import {
  TITLE_PROPERTY,
  type DatabaseView,
  type PropertyDefinition,
  type PropertyType,
  type ViewFilter,
} from "./schema";

/** Context a query needs beyond the rows themselves. */
export type QueryContext = {
  /** The signed-in user's id; the "me" token in person filters resolves to it. Null when signed out. */
  userId: string | null;
  /** Local date as YYYY-MM-DD; the "today" token in date filters resolves to it. */
  today: string;
};

export type FilterOp = { op: string; label: string; needsValue: boolean };

const textOps: FilterOp[] = [
  { op: "contains", label: "contains", needsValue: true },
  { op: "notContains", label: "does not contain", needsValue: true },
  { op: "is", label: "is", needsValue: true },
  { op: "isNot", label: "is not", needsValue: true },
  { op: "isEmpty", label: "is empty", needsValue: false },
  { op: "isNotEmpty", label: "is not empty", needsValue: false },
];

const emptyOps: FilterOp[] = [
  { op: "isEmpty", label: "is empty", needsValue: false },
  { op: "isNotEmpty", label: "is not empty", needsValue: false },
];

const opsByType: Record<PropertyType | "title", FilterOp[]> = {
  title: textOps,
  text: textOps,
  url: textOps,
  number: [
    { op: "eq", label: "=", needsValue: true },
    { op: "neq", label: "≠", needsValue: true },
    { op: "gt", label: ">", needsValue: true },
    { op: "gte", label: "≥", needsValue: true },
    { op: "lt", label: "<", needsValue: true },
    { op: "lte", label: "≤", needsValue: true },
    ...emptyOps,
  ],
  select: [
    { op: "isAnyOf", label: "is any of", needsValue: true },
    { op: "isNoneOf", label: "is none of", needsValue: true },
    ...emptyOps,
  ],
  status: [
    { op: "isAnyOf", label: "is any of", needsValue: true },
    { op: "isNoneOf", label: "is none of", needsValue: true },
    ...emptyOps,
  ],
  multiSelect: [
    { op: "hasAnyOf", label: "has any of", needsValue: true },
    { op: "hasAllOf", label: "has all of", needsValue: true },
    { op: "hasNoneOf", label: "has none of", needsValue: true },
    ...emptyOps,
  ],
  person: [
    { op: "hasAnyOf", label: "has any of", needsValue: true },
    { op: "hasNoneOf", label: "has none of", needsValue: true },
    ...emptyOps,
  ],
  date: [
    { op: "is", label: "is", needsValue: true },
    { op: "before", label: "is before", needsValue: true },
    { op: "after", label: "is after", needsValue: true },
    { op: "onOrBefore", label: "is on or before", needsValue: true },
    { op: "onOrAfter", label: "is on or after", needsValue: true },
    ...emptyOps,
  ],
  checkbox: [
    { op: "isChecked", label: "is checked", needsValue: false },
    { op: "isUnchecked", label: "is unchecked", needsValue: false },
  ],
};

/** Operators offered for a property type (or the row title), for building filter UI. */
export function filterOps(type: PropertyType | "title"): FilterOp[] {
  return opsByType[type];
}

const isDateKey = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

function stringList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const ids = value.filter((v): v is string => typeof v === "string" && v !== "");
  return ids.length > 0 ? ids : null;
}

/** Cell value of a row for a filter target, after type coercion. A null property means the title. */
function cellOf(row: QueryRow, property: PropertyDefinition | null): unknown {
  if (!property) return row.title === "" ? undefined : row.title;
  return readValue(property, row.values[property.id]);
}

/** True when the cell matches the condition. Conditions that cannot be evaluated match. */
function matches(cell: unknown, type: PropertyType | "title", filter: ViewFilter, ctx: QueryContext): boolean {
  const { op, value } = filter;
  if (!opsByType[type].some((o) => o.op === op)) return true;
  const empty = cell === undefined || cell === "";
  if (op === "isEmpty") return empty;
  if (op === "isNotEmpty") return !empty;
  if (op === "isChecked") return cell === true;
  if (op === "isUnchecked") return cell !== true;

  switch (type) {
    case "title":
    case "text":
    case "url": {
      if (typeof value !== "string" || value === "") return true;
      const needle = value.toLowerCase();
      const hay = typeof cell === "string" ? cell.toLowerCase() : "";
      if (op === "contains") return hay.includes(needle);
      if (op === "notContains") return !hay.includes(needle);
      if (op === "is") return hay === needle;
      return hay !== needle; // isNot
    }
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) return true;
      if (op === "neq") return typeof cell !== "number" || cell !== value;
      if (typeof cell !== "number") return false;
      if (op === "eq") return cell === value;
      if (op === "gt") return cell > value;
      if (op === "gte") return cell >= value;
      if (op === "lt") return cell < value;
      return cell <= value; // lte
    }
    case "select":
    case "status": {
      const ids = stringList(value);
      if (!ids) return true;
      const hit = typeof cell === "string" && ids.includes(cell);
      return op === "isAnyOf" ? hit : !hit;
    }
    case "multiSelect":
    case "person": {
      let ids = stringList(value);
      if (!ids) return true;
      if (type === "person") {
        // "me" resolves to the signed-in user and matches nothing when signed out.
        ids = ids.flatMap((id) => (id === "me" ? (ctx.userId ? [ctx.userId] : []) : [id]));
      }
      const have = Array.isArray(cell) ? (cell as string[]) : [];
      if (op === "hasAnyOf") return ids.some((id) => have.includes(id));
      if (op === "hasNoneOf") return !ids.some((id) => have.includes(id));
      return ids.every((id) => have.includes(id)); // hasAllOf
    }
    case "date": {
      const target = value === "today" ? ctx.today : value;
      if (!isDateKey(target)) return true;
      if (typeof cell !== "string") return false;
      if (op === "is") return cell === target;
      if (op === "before") return cell < target;
      if (op === "after") return cell > target;
      if (op === "onOrBefore") return cell <= target;
      return cell >= target; // onOrAfter
    }
    case "checkbox":
      return true;
  }
}

type QueryRow = { id: string; title: string; rank: string; values: Record<string, unknown> };

type SortKey = string | number | boolean | undefined;

function sortKeyOf(row: QueryRow, property: PropertyDefinition | null): SortKey {
  if (!property) return row.title === "" ? undefined : row.title;
  const cell = readValue(property, row.values[property.id]);
  switch (property.type) {
    case "text":
    case "url":
      return typeof cell === "string" && cell !== "" ? cell : undefined;
    case "number":
      return typeof cell === "number" ? cell : undefined;
    case "date":
      return typeof cell === "string" ? cell : undefined;
    case "checkbox":
      return cell === true; // missing counts as unchecked, never empty
    case "select":
    case "status": {
      if (typeof cell !== "string") return undefined;
      return (property.options ?? []).findIndex((o) => o.id === cell);
    }
    case "multiSelect": {
      if (!Array.isArray(cell)) return undefined;
      const options = property.options ?? [];
      return Math.min(...cell.map((id: string) => options.findIndex((o) => o.id === id)));
    }
    case "person":
      return Array.isArray(cell) ? (cell[0] as string) : undefined;
  }
}

function compareKeys(a: NonNullable<SortKey>, b: NonNullable<SortKey>): number {
  if (typeof a === "string" && typeof b === "string") {
    return a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
  }
  return Number(a) - Number(b);
}

/**
 * Filters and sorts database rows for a view. Does not mutate `rows`. Filter conditions
 * that cannot be evaluated (missing property, unknown operator, incomplete value) are
 * ignored. With no sorts the result keeps manual rank order.
 */
export function queryRows<T extends QueryRow>(
  rows: readonly T[],
  properties: readonly PropertyDefinition[],
  view: Pick<DatabaseView, "filters" | "sorts">,
  ctx: QueryContext,
): T[] {
  const byId = new Map(properties.map((p) => [p.id, p]));

  const conditions: { property: PropertyDefinition | null; filter: ViewFilter }[] = [];
  for (const filter of view.filters) {
    if (filter.propertyId === TITLE_PROPERTY) conditions.push({ property: null, filter });
    else {
      const property = byId.get(filter.propertyId);
      if (property) conditions.push({ property, filter });
    }
  }
  const kept = rows.filter((row) =>
    conditions.every(({ property, filter }) =>
      matches(cellOf(row, property), property ? property.type : "title", filter, ctx),
    ),
  );

  const sorts: { property: PropertyDefinition | null; sign: number }[] = [];
  for (const sort of view.sorts) {
    const sign = sort.direction === "desc" ? -1 : 1;
    if (sort.propertyId === TITLE_PROPERTY) sorts.push({ property: null, sign });
    else {
      const property = byId.get(sort.propertyId);
      if (property) sorts.push({ property, sign });
    }
  }

  const keyed = kept.map((row) => ({ row, keys: sorts.map((s) => sortKeyOf(row, s.property)) }));
  keyed.sort((x, y) => {
    for (let i = 0; i < sorts.length; i++) {
      const a = x.keys[i];
      const b = y.keys[i];
      if (a === undefined || b === undefined) {
        if (a === b) continue;
        return a === undefined ? 1 : -1; // empty values last in both directions
      }
      const c = compareKeys(a, b) * sorts[i]!.sign;
      if (c !== 0) return c;
    }
    if (x.row.rank !== y.row.rank) return x.row.rank < y.row.rank ? -1 : 1;
    return x.row.id < y.row.id ? -1 : x.row.id > y.row.id ? 1 : 0;
  });
  return keyed.map((k) => k.row);
}
