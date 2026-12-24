/** MCP tools for databases: rows, properties and views. */
import {
  addOption,
  addProperty,
  addView,
  createPage,
  docName,
  moveRow,
  optionColors,
  propertyTypes,
  readProperties,
  readViews,
  setValue,
  sortOptions,
  updateOption,
  updatePage,
  updateProperty,
  updateView,
  type DatabaseView,
  type PageMeta,
  type PropertyDefinition,
  type PropertyType,
} from "@revia/core";
import type * as Y from "yjs";
import { createRow, initializeDatabase, queryViewRows, readViewRows, valueWriter, type Row } from "../database";
import { acquireDoc } from "../docs";
import { translate } from "../i18n";
import { currentUserId } from "../session";
import type { HeadlessBlock } from "../transfer/headless";
import { workspaceDoc } from "../workspace";
import { ToolError, type ValueSchema } from "./args";
import { fillNewPage, parseMarkdown } from "./content-tools";
import {
  ADD,
  agentEdit,
  count,
  isRow,
  me,
  optBool,
  optObject,
  optStr,
  pages,
  pageSummary,
  people,
  READ,
  requirePage,
  requireParent,
  schema,
  SET,
  str,
  urlOf,
  urlPattern,
  visible,
  withDatabase,
  type Args,
} from "./context";
import type { Tool } from "./protocol";
import {
  findProperty,
  isDone,
  matchesCondition,
  planValues,
  readableFilter,
  readableSort,
  toReadableValue,
  toViewFilter,
  toViewSort,
  type FilterInput,
  type Person,
  type SortInput,
} from "./values";

const DEFAULT_ROW_LIMIT = 100;
const MAX_ROW_LIMIT = 500;
/** Rows one create_rows or update_rows call takes. */
const MAX_BATCH = 100;

// ---------------------------------------------------------------------------
// Descriptions

function describeProperty(property: PropertyDefinition) {
  const options = property.options?.length
    ? sortOptions(property.options).map((o) => ({ name: o.name, ...(o.complete ? { complete: true } : {}) }))
    : undefined;
  return { name: property.name, type: property.type, ...(options ? { options } : {}) };
}

function describeView(view: DatabaseView, properties: PropertyDefinition[], who: Person[]) {
  const nameOf = (id: string) => properties.find((p) => p.id === id)?.name;
  const filters = view.filters.map((f) => readableFilter(properties, f, who)).filter((f) => f !== null);
  const sorts = view.sorts.map((s) => readableSort(properties, s)).filter((s) => s !== null);
  const hidden = view.hiddenProperties.map(nameOf).filter((name) => name !== undefined);
  return {
    name: view.name,
    type: view.type,
    ...(view.type === "board" && view.groupBy ? { groupBy: nameOf(view.groupBy) ?? null } : {}),
    ...(filters.length ? { filters } : {}),
    ...(sorts.length ? { sorts } : {}),
    ...(hidden.length ? { hiddenProperties: hidden } : {}),
  };
}

function rowOut(row: Row, properties: PropertyDefinition[], who: Person[], only: PropertyDefinition[] = properties) {
  const values: Record<string, unknown> = {};
  for (const property of only) values[property.name] = toReadableValue(property, row.values[property.id], who);
  const done = isDone(properties, row.values);
  return { id: row.page.id, title: row.page.title || "Untitled", values, ...(done === null ? {} : { done }) };
}

/** A row's values for get_page; null when the row has left its database. */
export function readRow(all: PageMeta[], page: PageMeta) {
  if (!isRow(all, page)) return Promise.resolve(null);
  return withDatabase(page.parentId!, "read", (doc, properties) => {
    const found = readViewRows(page.parentId!, doc).find((r) => r.page.id === page.id);
    return found ? rowOut(found, properties, people()) : null;
  });
}

// ---------------------------------------------------------------------------
// Rows

/** Adds the planned options to the doc and lists them by property for the result. */
function writeOptions(doc: Y.Doc, created: ReturnType<typeof planValues>["created"]) {
  const byProperty: Record<string, string[]> = {};
  for (const option of created) {
    addOption(doc, option.propertyId, { id: option.id, name: option.name });
    (byProperty[option.property] ??= []).push(option.name);
  }
  return created.length ? { createdOptions: byProperty } : {};
}

/** The neighbours of a place in the database's manual order; none means the end. */
function rowPlace(rows: Row[], args: Args, moving: string | null = null) {
  const others = rows.filter((row) => row.page.id !== moving);
  const afterId = optStr(args, "afterId");
  const beforeId = optStr(args, "beforeId");
  if (afterId && beforeId) throw new ToolError(`Use either "afterId" or "beforeId", not both.`);
  const anchor = afterId ?? beforeId;
  if (!anchor) return { afterId: null, beforeId: args.position === "start" ? (others[0]?.page.id ?? null) : null };
  const index = others.findIndex((row) => row.page.id === anchor);
  if (index < 0) throw new ToolError(`No row with id "${anchor}" in this database.`);
  return afterId
    ? { afterId, beforeId: others[index + 1]?.page.id ?? null }
    : { afterId: others[index - 1]?.page.id ?? null, beforeId: anchor };
}

export async function placeRow(databaseId: string, rowId: string, args: Args): Promise<void> {
  await withDatabase(databaseId, "write", (doc) => {
    const target = rowPlace(readViewRows(databaseId, doc), args, rowId);
    agentEdit(doc, () => moveRow(doc, rowId, target));
  });
}

type NewRow = { title: string; values?: Record<string, unknown>; markdown?: string };

/** Creates rows. Everything is checked first, so either all of them are added or none. */
async function createRows(databaseId: string, inputs: NewRow[], args: Args) {
  const all = await pages();
  const contents = inputs.map((row) => (row.markdown?.trim() ? parseMarkdown(row.markdown, all) : null));
  const result = await withDatabase(databaseId, "write", (doc, properties) => {
    const who = people();
    const plan = planValues(properties, who, me());
    const values = inputs.map((row, index) => {
      if (!row.title.trim()) throw new ToolError(`Row ${index + 1} has an empty title. No rows were created.`);
      return forRow(index, inputs.length, "No rows were created.", () => plan.values(row.values ?? {}));
    });
    const place = rowPlace(readViewRows(databaseId, doc), args);
    const ids: string[] = [];
    let options = {};
    agentEdit(doc, () => {
      options = writeOptions(doc, plan.created);
      let afterId = place.afterId;
      for (const [index, row] of inputs.entries()) {
        const id = createRow(databaseId, doc, { afterId, beforeId: place.beforeId, values: values[index]! });
        updatePage(workspaceDoc, id, { title: row.title.trim() });
        ids.push(id);
        afterId = id;
      }
    });
    const current = readProperties(doc);
    const byId = new Map(readViewRows(databaseId, doc).map((row) => [row.page.id, row]));
    return { rows: ids.map((id) => ({ ...rowOut(byId.get(id)!, current, who), ...urlOf(id) })), ...options };
  });
  await Promise.all(
    result.rows.map((row, index) => {
      const blocks: HeadlessBlock[] | null = contents[index]!;
      return blocks ? fillNewPage(row.id, blocks) : null;
    }),
  );
  return result;
}

/** Says which row of a batch an error is about, and that nothing was written. */
function forRow<T>(index: number, total: number, note: string, run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (total > 1 && error instanceof ToolError) throw new ToolError(`Row ${index + 1}: ${error.message} ${note}`);
    throw error;
  }
}

type RowUpdate = { rowId: string; title?: string; values?: Record<string, unknown> };

/** Updates rows of one or more databases. All of them are checked before the first is changed. */
async function updateRows(updates: RowUpdate[]) {
  const all = await pages();
  const note = "No rows were changed.";
  const byDatabase = new Map<string, RowUpdate[]>();
  updates.forEach((update, index) =>
    forRow(index, updates.length, note, () => {
      const page = requirePage(all, update.rowId);
      if (!isRow(all, page)) throw new ToolError(`"${page.title || page.id}" is not a database row. Use update_page for pages.`);
      if (update.title === undefined && update.values === undefined) throw new ToolError(`Give "title", "values" or both.`);
      if (update.title !== undefined && !update.title.trim()) throw new ToolError(`"title" must not be empty.`);
      byDatabase.set(page.parentId!, [...(byDatabase.get(page.parentId!) ?? []), update]);
    }),
  );
  const who = people();
  const groups = [...byDatabase];
  // Several databases: a first pass only checks, so an error in the second leaves the first alone.
  if (groups.length > 1) {
    for (const [databaseId, group] of groups) {
      await withDatabase(databaseId, "write", (_doc, properties) => {
        const plan = planValues(properties, who, me());
        for (const update of group) forRow(updates.indexOf(update), updates.length, note, () => plan.values(update.values ?? {}));
      });
    }
  }
  const rows = new Map<string, ReturnType<typeof rowOut>>();
  const createdOptions: Record<string, string[]> = {};
  for (const [databaseId, group] of groups) {
    await withDatabase(databaseId, "write", (doc, properties) => {
      const plan = planValues(properties, who, me());
      const values = group.map((update) => forRow(updates.indexOf(update), updates.length, note, () => plan.values(update.values ?? {})));
      const writer = valueWriter();
      agentEdit(doc, () => {
        for (const [name, options] of Object.entries(writeOptions(doc, plan.created).createdOptions ?? {})) {
          createdOptions[name] = [...(createdOptions[name] ?? []), ...options];
        }
        group.forEach((update, index) => {
          if (update.title !== undefined) updatePage(workspaceDoc, update.rowId, { title: update.title.trim() });
          for (const [propertyId, value] of Object.entries(values[index]!)) setValue(doc, update.rowId, propertyId, value, writer);
        });
      });
      const current = readProperties(doc);
      const wanted = new Set(group.map((update) => update.rowId));
      for (const row of readViewRows(databaseId, doc)) if (wanted.has(row.page.id)) rows.set(row.page.id, rowOut(row, current, who));
    });
  }
  return {
    // An archived row is updated too, but no view lists it.
    rows: [...new Set(updates.map((update) => update.rowId))].map((id) => rows.get(id) ?? { id, archived: true }),
    ...(Object.keys(createdOptions).length ? { createdOptions } : {}),
  };
}

// ---------------------------------------------------------------------------
// Schema and views

type OptionInput = { name: string; newName?: string; color?: string; complete?: boolean };
type PropertyInput = { name: string; type: PropertyType; options?: unknown[] };

const OPTION_FIELDS = { color: { type: "string", enum: optionColors }, complete: { type: "boolean" } } as const;

/** Options as names or as objects. */
function optionInputs(input: unknown[] | undefined): OptionInput[] {
  return (input ?? []).map((item) => {
    const option = typeof item === "string" ? { name: item } : (item as OptionInput | null);
    if (!option || typeof option !== "object" || typeof option.name !== "string" || !option.name.trim()) {
      throw new ToolError(`Each option needs a name: "High" or {"name": "High", "color": "red"}.`);
    }
    if (option.color !== undefined && !(optionColors as readonly string[]).includes(option.color)) {
      throw new ToolError(`Unknown color "${option.color}". Colors: ${optionColors.join(", ")}.`);
    }
    if (option.newName !== undefined && (typeof option.newName !== "string" || !option.newName.trim())) throw new ToolError(`"newName" must not be empty.`);
    return { ...option, name: option.name.trim() };
  });
}

const hasOptions = (type: PropertyType) => type === "select" || type === "multiSelect" || type === "status";

function checkNewProperty(existing: readonly { name: string }[], input: PropertyInput): OptionInput[] {
  const name = input.name.trim();
  if (!name) throw new ToolError("A property needs a name.");
  if (existing.some((p) => p.name.trim().toLowerCase() === name.toLowerCase())) throw new ToolError(`There is already a property named "${name}".`);
  const options = optionInputs(input.options);
  if (options.length && !hasOptions(input.type)) throw new ToolError(`"${name}" has type ${input.type}, which takes no options.`);
  return options;
}

function writeOption(doc: Y.Doc, propertyId: string, option: OptionInput): void {
  const id = addOption(doc, propertyId, { name: option.newName?.trim() ?? option.name, color: option.color });
  if (option.complete !== undefined) updateOption(doc, propertyId, id, { complete: option.complete });
}

function writeProperty(doc: Y.Doc, input: PropertyInput, options: OptionInput[]): string {
  const id = addProperty(doc, { name: input.name.trim(), type: input.type });
  // A status without options leaves an empty board; start it like a new database does.
  const seed: OptionInput[] =
    input.type === "status" && options.length === 0
      ? [
          { name: translate("database.seed.statusTodo"), color: "gray" },
          { name: translate("database.seed.statusInProgress"), color: "blue" },
          { name: translate("database.seed.statusDone"), color: "green", complete: true },
        ]
      : options;
  for (const option of seed) writeOption(doc, id, option);
  return id;
}

const PROPERTY_FIELDS: Record<string, ValueSchema> = {
  name: { type: "string" },
  type: { type: "string", enum: propertyTypes },
  options: {
    type: "array",
    description:
      'For select, multiSelect and status: names, or objects like {"name": "Done", "color": "green", "complete": true}. ' +
      `complete marks a status that counts as done. Colors: ${optionColors.join(", ")}.`,
  },
};

const FILTERS: ValueSchema = {
  type: "array",
  description:
    'Conditions that must all match, for example {"property": "Due", "op": "onOrBefore", "value": "today"}. "title" is the row title. ' +
    "Ops: text contains, notContains, is, isNot; number eq, neq, gt, gte, lt, lte; select and status isAnyOf, isNoneOf; " +
    "multiSelect hasAnyOf, hasAllOf, hasNoneOf; person hasAnyOf, hasNoneOf; date is, before, after, onOrBefore, onOrAfter (YYYY-MM-DD or today); " +
    "checkbox isChecked, isUnchecked; all but checkbox isEmpty, isNotEmpty.",
  items: {
    type: "object",
    properties: { property: { type: "string" }, op: { type: "string" }, value: {} },
    required: ["property", "op"],
    additionalProperties: false,
  },
};

const SORTS: ValueSchema = {
  type: "array",
  description: 'For example {"property": "Due", "direction": "desc"}; the first one matters most.',
  items: {
    type: "object",
    properties: { property: { type: "string" }, direction: { type: "string", enum: ["asc", "desc"] } },
    required: ["property"],
    additionalProperties: false,
  },
};

const VIEW_FIELDS: Record<string, ValueSchema> = {
  groupBy: { type: "string", description: "Board columns: a status or select property." },
  filters: { ...FILTERS, description: "Conditions that must all match, as in query_rows." },
  sorts: { ...SORTS, description: "As in query_rows." },
  hiddenProperties: { type: "array", items: { type: "string" }, description: "Properties the view does not show." },
};

function groupProperty(properties: PropertyDefinition[], key: string | null): PropertyDefinition | null {
  if (key === null) return properties.find((p) => p.type === "status") ?? properties.find((p) => p.type === "select") ?? null;
  const property = findProperty(properties, key);
  if (property.type !== "status" && property.type !== "select") throw new ToolError(`A board can only group by a status or select property; "${property.name}" is ${property.type}.`);
  return property;
}

function viewPatch(properties: PropertyDefinition[], args: Args) {
  const who = people();
  const filters = args.filters as FilterInput[] | undefined;
  const sorts = args.sorts as SortInput[] | undefined;
  const hidden = args.hiddenProperties as string[] | undefined;
  return {
    ...(filters ? { filters: filters.map((f) => toViewFilter(properties, f, who)) } : {}),
    ...(sorts ? { sorts: sorts.map((s) => toViewSort(properties, s)) } : {}),
    ...(hidden ? { hiddenProperties: hidden.map((key) => findProperty(properties, key).id) } : {}),
  };
}

function findView(doc: Y.Doc, name: string): DatabaseView {
  const views = readViews(doc);
  const lower = name.trim().toLowerCase();
  const view = views.find((v) => v.id === name) ?? views.find((v) => v.name.trim().toLowerCase() === lower);
  if (!view) throw new ToolError(`Unknown view "${name}". Views: ${views.map((v) => `"${v.name}"`).join(", ") || "none"}.`);
  return view;
}

// ---------------------------------------------------------------------------
// Tools

const DATABASE_ID = { type: "string", description: "Id from list_databases." } as const;
const VALUES: ValueSchema = {
  type: "object",
  description:
    'By property name, for example {"Status": "In progress", "Tags": ["UI"], "Due": "2026-01-31", "Person": "me"}. ' +
    "Options by name, people by login or \"me\", dates as YYYY-MM-DD, null clears. New select and multiSelect options are created; status options must exist.",
};
const PLACE: Record<string, ValueSchema> = {
  position: { type: "string", enum: ["end", "start"], description: "Default end. Ignored with afterId or beforeId." },
  afterId: { type: "string", description: "Place after this row." },
  beforeId: { type: "string", description: "Place before this row." },
};

export function databaseReadTools(): Tool[] {
  return [
    {
      name: "list_databases",
      description: "Lists the databases (boards and tables) with their properties, so you know which values query_rows and create_row accept.",
      inputSchema: schema({}),
      annotations: { title: "List databases", ...READ },
      run: async () => {
        const databases = visible(await pages(), false).filter((p) => p.kind === "database");
        const result = await Promise.all(
          databases.map((database) =>
            withDatabase(database.id, "read", (_doc, properties, current) => ({
              ...pageSummary(current, database),
              properties: properties.map(describeProperty),
            })),
          ),
        );
        return { databases: result, ...urlPattern() };
      },
    },
    {
      name: "get_database",
      description: "Describes one database: its properties (with option names; status options marked complete count as done) and its views with their filters and sorts.",
      inputSchema: schema({ databaseId: DATABASE_ID }, ["databaseId"]),
      annotations: { title: "Get database", ...READ },
      run: async (args) => {
        const id = str(args, "databaseId");
        return withDatabase(id, "read", (doc, properties, all) => ({
          ...pageSummary(all, requirePage(all, id)),
          ...urlOf(id),
          properties: properties.map(describeProperty),
          views: readViews(doc).map((view) => describeView(view, properties, people())),
          rowCount: readViewRows(id, doc).length,
        }));
      },
    },
    {
      name: "query_rows",
      description:
        "Lists rows (tasks, cards) of a database with their property values, in board order unless sorted. " +
        'For simple matches use "where": property name -> value, a list of values (any of them), or null (empty); options by name, people by login or "me". ' +
        'For ranges and other conditions use "filters". "view" starts from a saved view. Rows carry "done" when a status option is marked complete. ' +
        "When nextOffset is returned there are more rows.",
      inputSchema: schema(
        {
          databaseId: DATABASE_ID,
          where: { type: "object", description: 'For example {"Status": ["Todo", "In progress"], "Assignee": "me"}.' },
          filters: FILTERS,
          sorts: SORTS,
          view: { type: "string", description: "Name of a view whose filters (and sorts, unless given) apply too." },
          titleContains: { type: "string" },
          done: { type: "boolean", description: "Only rows that are done (true) or not done (false)." },
          properties: { type: "array", items: { type: "string" }, description: "Only return these properties." },
          limit: { type: "number", description: `Default ${DEFAULT_ROW_LIMIT}, at most ${MAX_ROW_LIMIT}.` },
          offset: { type: "number", description: "Rows to skip: the nextOffset of the previous page." },
        },
        ["databaseId"],
      ),
      annotations: { title: "Query rows", ...READ },
      run: async (args) => {
        const id = str(args, "databaseId");
        const titleContains = optStr(args, "titleContains")?.toLowerCase() ?? null;
        const done = optBool(args, "done");
        const limit = count(args, "limit", DEFAULT_ROW_LIMIT, MAX_ROW_LIMIT);
        const offset = count(args, "offset", 0, Number.MAX_SAFE_INTEGER, 0);
        return withDatabase(id, "read", (doc, properties) => {
          const who = people();
          const conditions = Object.entries(optObject(args, "where")).map(([key, value]) => ({ property: findProperty(properties, key), value }));
          const only = (args.properties as string[] | undefined)?.map((key) => findProperty(properties, key));
          const saved = args.view === undefined ? null : findView(doc, str(args, "view"));
          const own = viewPatch(properties, { filters: args.filters, sorts: args.sorts });
          const view: DatabaseView = {
            id: "",
            name: "",
            type: "table",
            rank: "",
            hiddenProperties: [],
            filters: [...(saved?.filters ?? []), ...(own.filters ?? [])],
            sorts: own.sorts ?? saved?.sorts ?? [],
          };
          const matching = queryViewRows(readViewRows(id, doc), properties, view).filter(
            (row) =>
              (titleContains === null || row.page.title.toLowerCase().includes(titleContains)) &&
              (done === null || isDone(properties, row.values) === done) &&
              conditions.every(({ property, value }) => matchesCondition(property, row.values[property.id], value, who, me())),
          );
          const end = offset + limit;
          return {
            total: matching.length,
            rows: matching.slice(offset, end).map((row) => rowOut(row, properties, who, only)),
            ...(end < matching.length ? { nextOffset: end } : {}),
            ...urlPattern(),
          };
        });
      },
    },
  ];
}

export function databaseWriteTools(): Tool[] {
  return [
    {
      name: "create_row",
      description: "Adds a row (task, card) to a database. Optional Markdown becomes the row's page content. For several rows use create_rows.",
      inputSchema: schema(
        { databaseId: DATABASE_ID, title: { type: "string" }, values: VALUES, markdown: { type: "string" }, ...PLACE },
        ["databaseId", "title"],
      ),
      annotations: { title: "Create row", ...ADD },
      run: async (args) => {
        const { rows, ...rest } = await createRows(str(args, "databaseId"), [args as unknown as NewRow], args);
        return { ...rows[0]!, ...rest };
      },
    },
    {
      name: "create_rows",
      description: `Adds up to ${MAX_BATCH} rows (tasks, cards) to a database at once, in the given order. Either all rows are added or, when one is invalid, none.`,
      inputSchema: schema(
        {
          databaseId: DATABASE_ID,
          rows: {
            type: "array",
            items: {
              type: "object",
              properties: { title: { type: "string" }, values: VALUES, markdown: { type: "string", description: "The row's page content." } },
              required: ["title"],
              additionalProperties: false,
            },
          },
          ...PLACE,
        },
        ["databaseId", "rows"],
      ),
      annotations: { title: "Create rows", ...ADD },
      run: (args) => createRows(str(args, "databaseId"), batch<NewRow>(args, "rows"), args),
    },
    {
      name: "update_row",
      description:
        'Changes a row\'s title and/or property values, for example {"Status": "Done"}. Other values stay as they are. For several rows use update_rows; to change the row\'s text use the page tools.',
      inputSchema: schema({ rowId: { type: "string" }, title: { type: "string" }, values: VALUES }, ["rowId"]),
      annotations: { title: "Update row", ...SET },
      run: async (args) => {
        const { rows, ...rest } = await updateRows([args as unknown as RowUpdate]);
        return { ...rows[0]!, ...rest };
      },
    },
    {
      name: "update_rows",
      description: `Changes up to ${MAX_BATCH} rows at once, for example to set several tasks to Done. Either all are changed or, when one is invalid, none.`,
      inputSchema: schema(
        {
          rows: {
            type: "array",
            items: {
              type: "object",
              properties: { rowId: { type: "string" }, title: { type: "string" }, values: VALUES },
              required: ["rowId"],
              additionalProperties: false,
            },
          },
        },
        ["rows"],
      ),
      annotations: { title: "Update rows", ...SET },
      run: (args) => updateRows(batch<RowUpdate>(args, "rows")),
    },
    {
      name: "create_database",
      description:
        "Creates a database with a table view, and a board when it has a status or select property. " +
        "Without properties it starts as a task board with status, priority, tags and due date, named in the app's language; the result has the names.",
      inputSchema: schema(
        {
          title: { type: "string" },
          parentId: { type: "string", description: "Page or folder to put it in. Default: the top level." },
          properties: {
            type: "array",
            items: { type: "object", properties: PROPERTY_FIELDS, required: ["name", "type"], additionalProperties: false },
          },
        },
        ["title"],
      ),
      annotations: { title: "Create database", ...ADD },
      run: async (args) => {
        const all = await pages();
        const title = str(args, "title");
        const parentId = optStr(args, "parentId");
        if (parentId !== null) requireParent(all, parentId);
        const inputs = args.properties as PropertyInput[] | undefined;
        const options = inputs?.map((input, index) => checkNewProperty(inputs.slice(0, index), input));
        let id = "";
        agentEdit(null, () => {
          id = createPage(workspaceDoc, { title, parentId, kind: "database", createdBy: currentUserId() });
        });
        // A new doc has nothing to sync; filling it needs only local state.
        const { doc, ready, release } = acquireDoc(docName.database(id));
        try {
          await ready;
          agentEdit(doc, () => {
            if (!inputs?.length) return initializeDatabase(doc, "kanban");
            inputs.forEach((input, index) => writeProperty(doc, input, options![index]!));
            const group = groupProperty(readProperties(doc), null);
            if (group) addView(doc, { name: translate("database.board.title"), type: "board", groupBy: group.id });
            addView(doc, { name: translate("database.table.title"), type: "table" });
          });
          const properties = readProperties(doc);
          const page = (await pages()).find((p) => p.id === id)!;
          return {
            ...pageSummary(await pages(), page),
            ...urlOf(id),
            properties: properties.map(describeProperty),
            views: readViews(doc).map((view) => describeView(view, properties, people())),
          };
        } finally {
          release();
        }
      },
    },
    {
      name: "add_property",
      description: "Adds a property (column) to a database.",
      inputSchema: schema({ databaseId: DATABASE_ID, ...PROPERTY_FIELDS }, ["databaseId", "name", "type"]),
      annotations: { title: "Add property", ...ADD },
      run: (args) =>
        withDatabase(str(args, "databaseId"), "write", (doc, properties) => {
          const input = args as unknown as PropertyInput;
          const options = checkNewProperty(properties, input);
          let id = "";
          agentEdit(doc, () => {
            id = writeProperty(doc, input, options);
          });
          return describeProperty(readProperties(doc).find((p) => p.id === id)!);
        }),
    },
    {
      name: "update_property",
      description:
        "Renames a property, and adds, renames or recolors its options. Options are matched by name: unknown ones are added, known ones changed; options you leave out stay. " +
        "Types cannot be changed and nothing is removed.",
      inputSchema: schema(
        {
          databaseId: DATABASE_ID,
          property: { type: "string", description: "Current name." },
          name: { type: "string", description: "New name." },
          options: {
            type: "array",
            items: {
              type: "object",
              properties: { name: { type: "string" }, newName: { type: "string" }, ...OPTION_FIELDS },
              required: ["name"],
              additionalProperties: false,
            },
            description: 'For example {"name": "Todo", "newName": "To do", "color": "gray"}. complete marks a status that counts as done.',
          },
        },
        ["databaseId", "property"],
      ),
      annotations: { title: "Update property", ...SET },
      run: (args) =>
        withDatabase(str(args, "databaseId"), "write", (doc, properties) => {
          const property = findProperty(properties, str(args, "property"));
          const name = args.name === undefined ? null : str(args, "name");
          const options = optionInputs(args.options as unknown[] | undefined);
          if (name === null && options.length === 0) throw new ToolError(`Give "name", "options" or both.`);
          if (options.length && !hasOptions(property.type)) throw new ToolError(`"${property.name}" has type ${property.type}, which takes no options.`);
          if (name !== null) checkNewProperty(properties.filter((p) => p.id !== property.id), { name, type: property.type });
          const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
          for (const option of options) {
            const clash = option.newName !== undefined && property.options?.find((o) => same(o.name, option.newName!) && !same(o.name, option.name));
            if (clash) throw new ToolError(`"${property.name}" already has an option named "${clash.name}".`);
          }
          agentEdit(doc, () => {
            if (name !== null) updateProperty(doc, property.id, { name });
            for (const option of options) {
              const known = readProperties(doc).find((p) => p.id === property.id)?.options?.find((o) => same(o.name, option.name));
              if (!known) writeOption(doc, property.id, option);
              else updateOption(doc, property.id, known.id, { name: option.newName?.trim(), color: option.color, complete: option.complete });
            }
          });
          return describeProperty(readProperties(doc).find((p) => p.id === property.id)!);
        }),
    },
    {
      name: "create_view",
      description: "Adds a board or table view to a database, optionally with filters and sorts.",
      inputSchema: schema(
        { databaseId: DATABASE_ID, name: { type: "string" }, type: { type: "string", enum: ["board", "table"] }, ...VIEW_FIELDS },
        ["databaseId", "name", "type"],
      ),
      annotations: { title: "Create view", ...ADD },
      run: (args) =>
        withDatabase(str(args, "databaseId"), "write", (doc, properties) => {
          const name = str(args, "name");
          const type = args.type as "board" | "table";
          if (readViews(doc).some((v) => v.name.trim().toLowerCase() === name.toLowerCase())) {
            throw new ToolError(`There is already a view named "${name}". Change it with update_view.`);
          }
          if (type === "table" && args.groupBy !== undefined) throw new ToolError(`Only boards have "groupBy".`);
          const group = type === "board" ? groupProperty(properties, optStr(args, "groupBy")) : null;
          if (type === "board" && !group) throw new ToolError("A board needs a status or select property. Add one with add_property first.");
          const patch = viewPatch(properties, args);
          let id = "";
          agentEdit(doc, () => {
            id = addView(doc, { name, type, groupBy: group?.id ?? null });
            updateView(doc, id, patch);
          });
          return describeView(readViews(doc).find((v) => v.id === id)!, properties, people());
        }),
    },
    {
      name: "update_view",
      description:
        "Changes a view for everyone who uses it: its name, grouping, filters, sorts or hidden properties. " +
        "A list you give replaces the old one ([] clears it); what you leave out stays.",
      inputSchema: schema(
        { databaseId: DATABASE_ID, view: { type: "string", description: "Current name." }, name: { type: "string", description: "New name." }, ...VIEW_FIELDS },
        ["databaseId", "view"],
      ),
      annotations: { title: "Update view", ...SET },
      run: (args) =>
        withDatabase(str(args, "databaseId"), "write", (doc, properties) => {
          const view = findView(doc, str(args, "view"));
          if (view.type === "table" && args.groupBy !== undefined) throw new ToolError(`"${view.name}" is a table; only boards have "groupBy".`);
          const patch = {
            ...viewPatch(properties, args),
            ...(args.name === undefined ? {} : { name: str(args, "name") }),
            ...(args.groupBy === undefined ? {} : { groupBy: groupProperty(properties, str(args, "groupBy"))!.id }),
          };
          if (Object.keys(patch).length === 0) throw new ToolError(`Give "name", "groupBy", "filters", "sorts" or "hiddenProperties".`);
          agentEdit(doc, () => updateView(doc, view.id, patch));
          return describeView(readViews(doc).find((v) => v.id === view.id)!, properties, people());
        }),
    },
  ];
}

function batch<T>(args: Args, key: string): T[] {
  const items = args[key] as T[];
  if (items.length === 0) throw new ToolError(`"${key}" is empty.`);
  if (items.length > MAX_BATCH) throw new ToolError(`"${key}" has ${items.length} entries; send at most ${MAX_BATCH} per call.`);
  return items;
}
