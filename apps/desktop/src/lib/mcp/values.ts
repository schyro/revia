/**
 * Turns database values into what an agent reads (option names, logins) and agent input
 * back into stored values. Pure, so the rules are testable without docs.
 */
import {
  filterOps,
  isRowComplete,
  readValue,
  sortOptions,
  TITLE_PROPERTY,
  type PropertyDefinition,
  type ViewFilter,
  type ViewSort,
} from "@revia/core";
import { ToolError } from "./protocol";

export type Person = { id: string; login: string };

/** Finds a property by id or by name (case-insensitive). */
export function findProperty(properties: readonly PropertyDefinition[], key: string): PropertyDefinition {
  const lower = key.trim().toLowerCase();
  const property = properties.find((p) => p.id === key) ?? properties.find((p) => p.name.trim().toLowerCase() === lower);
  if (!property) {
    throw new ToolError(`Unknown property "${key}". Properties: ${properties.map((p) => `"${p.name}"`).join(", ") || "none"}.`);
  }
  return property;
}

/** Called for an option name a property does not have yet; returns the id of the option to use. */
export type CreateOption = (property: PropertyDefinition, name: string) => string;

function optionId(property: PropertyDefinition, input: string, create?: CreateOption): string {
  const options = property.options ?? [];
  const lower = input.trim().toLowerCase();
  const option = options.find((o) => o.id === input) ?? options.find((o) => o.name.trim().toLowerCase() === lower);
  if (!option) {
    // A new status is a new board column, so a typo there must not create one.
    if (create && property.type !== "status" && input.trim()) return create(property, input.trim());
    const names = sortOptions(options).map((o) => `"${o.name}"`).join(", ");
    throw new ToolError(`"${input}" is not an option of "${property.name}". Options: ${names || "none"}.`);
  }
  return option.id;
}

function personId(people: readonly Person[], input: string, me: string | null): string {
  const value = input.trim().replace(/^@/, "");
  if (value.toLowerCase() === "me") {
    if (!me) throw new ToolError(`"me" needs a signed-in teamspace.`);
    return me;
  }
  const lower = value.toLowerCase();
  const person = people.find((p) => p.id === value) ?? people.find((p) => p.login.toLowerCase() === lower);
  if (!person) {
    throw new ToolError(`Unknown person "${input}". Known people: ${people.map((p) => p.login).join(", ") || "none"}.`);
  }
  return person.id;
}

function list(input: unknown): unknown[] {
  return Array.isArray(input) ? input : [input];
}

function strings(property: PropertyDefinition, input: unknown): string[] {
  return list(input).map((item) => {
    if (typeof item !== "string") throw new ToolError(`"${property.name}" takes text values.`);
    return item;
  });
}

/**
 * Converts an agent's value to the stored form. `null` clears (returns undefined).
 * Select-like values take option names or ids; people take logins, ids or "me". With
 * `create`, unknown select and multi-select options are created.
 */
export function toStoredValue(
  property: PropertyDefinition,
  input: unknown,
  people: readonly Person[],
  me: string | null,
  create?: CreateOption,
): unknown {
  if (input === null || input === undefined) return undefined;
  switch (property.type) {
    case "text":
    case "url":
      if (typeof input !== "string") throw new ToolError(`"${property.name}" takes a string.`);
      return input === "" ? undefined : input;
    case "number": {
      const n = typeof input === "number" ? input : typeof input === "string" && input.trim() ? Number(input) : NaN;
      if (!Number.isFinite(n)) throw new ToolError(`"${property.name}" takes a number.`);
      return n;
    }
    case "checkbox":
      if (typeof input === "boolean") return input;
      if (input === "true" || input === "false") return input === "true";
      throw new ToolError(`"${property.name}" takes true or false.`);
    case "date":
      if (typeof input !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input)) {
        throw new ToolError(`"${property.name}" takes a date as YYYY-MM-DD.`);
      }
      return input;
    case "select":
    case "status":
      if (typeof input !== "string") throw new ToolError(`"${property.name}" takes one option name.`);
      return optionId(property, input, create);
    case "multiSelect": {
      const ids = [...new Set(strings(property, input).map((name) => optionId(property, name, create)))];
      return ids.length ? ids : undefined;
    }
    case "person": {
      const ids = [...new Set(strings(property, input).map((name) => personId(people, name, me)))];
      return ids.length ? ids : undefined;
    }
  }
}

/** A stored value as an agent reads it: option names and logins instead of ids. */
export function toReadableValue(property: PropertyDefinition, raw: unknown, people: readonly Person[]): unknown {
  const value = readValue(property, raw);
  if (value === undefined) return null;
  const optionName = (id: string) => property.options?.find((o) => o.id === id)?.name ?? id;
  switch (property.type) {
    case "select":
    case "status":
      return optionName(value as string);
    case "multiSelect":
      return (value as string[]).map(optionName);
    case "person":
      return (value as string[]).map((id) => people.find((p) => p.id === id)?.login ?? id);
    default:
      return value;
  }
}

/**
 * Whether a row counts as done, as for reminders: a status option marked complete. Null
 * when no status property has a complete option, so "done" would mean nothing.
 */
export function isDone(properties: PropertyDefinition[], values: Record<string, unknown>): boolean | null {
  const known = properties.some((p) => p.type === "status" && p.options?.some((o) => o.complete === true));
  return known ? isRowComplete(properties, values) : null;
}

/**
 * Whether a stored value matches a `where` condition. `null` matches an empty value; a
 * list matches any of its items; for multi-value properties any shared item matches.
 */
export function matchesCondition(
  property: PropertyDefinition,
  raw: unknown,
  condition: unknown,
  people: readonly Person[],
  me: string | null,
): boolean {
  const value = readValue(property, raw);
  if (condition === null) return value === undefined;
  const wanted = list(condition).map((item) => toStoredValue(property, item, people, me));
  if (value === undefined) return false;
  const have = Array.isArray(value) ? value : [value];
  return wanted.some((w) => (Array.isArray(w) ? w : [w]).some((item) => have.includes(item)));
}

/**
 * Values for several rows of one database. Options that do not exist yet are planned, once
 * each, and only written when the caller adds `created` to the doc, so nothing changes
 * when a later value turns out to be invalid.
 */
export function planValues(definitions: readonly PropertyDefinition[], people: readonly Person[], me: string | null) {
  const properties = definitions.map((p) => ({ ...p }));
  const created: { propertyId: string; property: string; id: string; name: string }[] = [];
  const create: CreateOption = (property, name) => {
    const id = crypto.randomUUID();
    property.options = [...(property.options ?? []), { id, name, color: "gray" }];
    created.push({ propertyId: property.id, property: property.name, id, name });
    return id;
  };
  return {
    created,
    values(input: Record<string, unknown>): Record<string, unknown> {
      const result: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(input)) {
        const property = findProperty(properties, key);
        result[property.id] = toStoredValue(property, value, people, me, create);
      }
      return result;
    },
  };
}

// ---------------------------------------------------------------------------
// Filters and sorts, as saved views store them

export type FilterInput = { property: string; op: string; value?: unknown };
export type SortInput = { property: string; direction?: "asc" | "desc" };

/** A property, or null for the row title. */
function filterTarget(properties: readonly PropertyDefinition[], key: string): PropertyDefinition | null {
  const lower = key.trim().toLowerCase();
  const named = properties.some((p) => p.id === key || p.name.trim().toLowerCase() === lower);
  return !named && lower === TITLE_PROPERTY ? null : findProperty(properties, key);
}

function filterValue(property: PropertyDefinition | null, input: unknown, people: readonly Person[]): unknown {
  const name = property?.name ?? "title";
  switch (property?.type) {
    case "person":
      // "me" stays a token: a shared view means whoever is looking at it.
      return list(input).map((item) => {
        if (typeof item !== "string") throw new ToolError(`"${name}" takes logins or "me".`);
        return item.trim().toLowerCase() === "me" ? "me" : personId(people, item, null);
      });
    case "select":
    case "status":
    case "multiSelect":
      return strings(property, input).map((option) => optionId(property, option));
    case "date":
      if (typeof input === "string" && input.trim().toLowerCase() === "today") return "today";
      return toStoredValue(property, input, people, null);
    case "number":
      return toStoredValue(property, input, people, null);
    default:
      if (typeof input !== "string" || !input) throw new ToolError(`A filter on "${name}" takes a non-empty string.`);
      return input;
  }
}

export function toViewFilter(properties: readonly PropertyDefinition[], input: FilterInput, people: readonly Person[]): ViewFilter {
  const property = filterTarget(properties, input.property);
  const ops = filterOps(property?.type ?? "title");
  const op = ops.find((o) => o.op.toLowerCase() === input.op.trim().toLowerCase());
  if (!op) throw new ToolError(`Unknown op "${input.op}" for "${input.property}". Ops: ${ops.map((o) => o.op).join(", ")}.`);
  const filter = { id: crypto.randomUUID(), propertyId: property?.id ?? TITLE_PROPERTY, op: op.op };
  if (!op.needsValue) return filter;
  if (input.value === undefined || input.value === null || (Array.isArray(input.value) && input.value.length === 0)) {
    throw new ToolError(`The filter "${input.property}" ${op.op} needs a value.`);
  }
  return { ...filter, value: filterValue(property, input.value, people) };
}

export function toViewSort(properties: readonly PropertyDefinition[], input: SortInput): ViewSort {
  return { propertyId: filterTarget(properties, input.property)?.id ?? TITLE_PROPERTY, direction: input.direction ?? "asc" };
}

/** A stored filter or sort target by name; null when the property is gone. */
function targetName(properties: readonly PropertyDefinition[], id: string): string | null {
  return id === TITLE_PROPERTY ? TITLE_PROPERTY : (properties.find((p) => p.id === id)?.name ?? null);
}

export function readableFilter(properties: readonly PropertyDefinition[], filter: ViewFilter, people: readonly Person[]): FilterInput | null {
  const name = targetName(properties, filter.propertyId);
  if (name === null) return null;
  const property = properties.find((p) => p.id === filter.propertyId);
  const one = (value: unknown) =>
    property?.options?.find((o) => o.id === value)?.name ?? (property?.type === "person" ? people.find((p) => p.id === value)?.login : undefined) ?? value;
  const value = Array.isArray(filter.value) ? filter.value.map(one) : filter.value;
  return { property: name, op: filter.op, ...(value === undefined ? {} : { value }) };
}

export function readableSort(properties: readonly PropertyDefinition[], sort: ViewSort): SortInput | null {
  const name = targetName(properties, sort.propertyId);
  return name === null ? null : { property: name, direction: sort.direction };
}
