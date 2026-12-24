/**
 * Checks tool arguments against the tool's input schema before it runs. Agents often send
 * a list or an object as a JSON string, one item instead of a list, or a number as text;
 * those are converted. Anything else that does not fit, and every unknown argument, is
 * refused with a message that says what the tool takes, instead of being ignored.
 */

export type ValueSchema = {
  type?: string | readonly string[];
  description?: string;
  enum?: readonly string[];
  items?: ValueSchema;
  properties?: Record<string, ValueSchema>;
  required?: readonly string[];
  additionalProperties?: boolean;
};

export type JsonSchema = ValueSchema & { type: "object"; properties: Record<string, ValueSchema> };

/** A failure reported to the agent as a tool result (`isError`), not as a protocol error. */
export class ToolError extends Error {}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const ARTICLES: Record<string, string> = {
  string: "a string",
  number: "a number",
  boolean: "true or false",
  array: "a list",
  object: "an object",
  null: "null",
};

/** `value` as `type`, or undefined when it does not fit. */
function convert(value: unknown, type: string): unknown {
  switch (type) {
    case "null":
      return value === null ? null : undefined;
    case "string":
      return typeof value === "string" ? value : typeof value === "number" ? String(value) : undefined;
    case "number": {
      const n = typeof value === "string" && value.trim() ? Number(value) : value;
      return typeof n === "number" && Number.isFinite(n) ? n : undefined;
    }
    case "boolean":
      if (typeof value === "boolean") return value;
      return value === "true" ? true : value === "false" ? false : undefined;
    case "object": {
      const parsed = typeof value === "string" ? parseJson(value) : value;
      return isObject(parsed) ? parsed : undefined;
    }
    case "array": {
      if (Array.isArray(value)) return value;
      const parsed = typeof value === "string" && value.trim().startsWith("[") ? parseJson(value) : undefined;
      if (Array.isArray(parsed)) return parsed;
      return value === null ? undefined : [value];
    }
    default:
      return value;
  }
}

function check(value: unknown, schema: ValueSchema, path: string): unknown {
  if (schema.type === undefined) return value;
  const types = typeof schema.type === "string" ? [schema.type] : schema.type;
  let result: unknown;
  for (const type of types) {
    result = convert(value, type);
    if (result !== undefined) break;
  }
  if (result === undefined) throw new ToolError(`"${path}" must be ${types.map((type) => ARTICLES[type] ?? type).join(" or ")}.`);
  if (schema.enum && typeof result === "string" && !schema.enum.includes(result)) {
    throw new ToolError(`"${path}" must be one of: ${schema.enum.join(", ")}.`);
  }
  if (Array.isArray(result) && schema.items) {
    const items = schema.items;
    return result.map((item, index) => check(item, items, `${path}[${index}]`));
  }
  if (isObject(result) && schema.properties) return checkObject(result, schema, path);
  return result;
}

function checkObject(input: Record<string, unknown>, schema: ValueSchema, path: string): Record<string, unknown> {
  const properties = schema.properties ?? {};
  const required = schema.required ?? [];
  const names = Object.keys(properties).map((name) => (required.includes(name) ? `${name} (required)` : name));
  const takes = names.length ? `It takes: ${names.join(", ")}.` : "It takes no arguments.";
  const result: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(input)) {
    const property = Object.prototype.hasOwnProperty.call(properties, name) ? properties[name] : undefined;
    if (!property) {
      if (schema.additionalProperties === false) throw new ToolError(`Unknown argument "${name}" in ${path}. ${takes}`);
      result[name] = value;
      continue;
    }
    // Some clients send null for every optional argument they leave out.
    const nullable = Array.isArray(property.type) && property.type.includes("null");
    if (value === undefined || (value === null && !nullable)) continue;
    result[name] = check(value, property, path.includes("[") ? `${path}.${name}` : name);
  }
  const missing = required.filter((name) => result[name] === undefined);
  if (missing.length) throw new ToolError(`${missing.map((name) => `"${name}"`).join(", ")} missing in ${path}. ${takes}`);
  return result;
}

/** The arguments of a call to `tool`, converted to its schema. Throws `ToolError` when they do not fit. */
export function checkArgs(tool: string, schema: JsonSchema, input: Record<string, unknown>): Record<string, unknown> {
  return checkObject(input, schema, tool);
}
