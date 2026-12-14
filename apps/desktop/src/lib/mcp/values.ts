/**
 * Turns database values into what an agent reads (option names, logins) and agent input
 * back into stored values. Pure, so the rules are testable without docs.
 */
import { isRowComplete, readValue, sortOptions, type PropertyDefinition } from "@revia/core";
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

function optionId(property: PropertyDefinition, input: string): string {
  const options = property.options ?? [];
  const lower = input.trim().toLowerCase();
  const option = options.find((o) => o.id === input) ?? options.find((o) => o.name.trim().toLowerCase() === lower);
  if (!option) {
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
 * Select-like values take option names or ids; people take logins, ids or "me".
 */
export function toStoredValue(
  property: PropertyDefinition,
  input: unknown,
  people: readonly Person[],
  me: string | null,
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
      return optionId(property, input);
    case "multiSelect": {
      const ids = [...new Set(strings(property, input).map((name) => optionId(property, name)))];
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
