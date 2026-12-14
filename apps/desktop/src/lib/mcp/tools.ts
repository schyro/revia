/**
 * The MCP tools (ADR 0015). They act on the teamspace open in the app, through the same
 * helpers the UI uses, and validate what they read with the `@revia/core` schemas.
 */
import { yXmlFragmentToBlocks } from "@blocknote/core/yjs";
import {
  createPage,
  docName,
  hiddenTreeIds,
  inactiveTreeIds,
  isTrashed,
  readPages,
  readProperties,
  readViews,
  restoreFromArchive,
  restoreFromTrash,
  setValue,
  sortOptions,
  trashPage,
  trashedTreeIds,
  updatePage,
  type PageMeta,
  type PropertyDefinition,
} from "@revia/core";
import type * as Y from "yjs";
import { createRow, readViewRows, valueWriter, type Row } from "../database";
import { acquireDoc, openSyncedDoc, waitForSync } from "../docs";
import { useMembersStore } from "../members";
import { searchPages } from "../search";
import { activeTeamspace, currentUserId, useSession } from "../session";
import { headlessEditor } from "../transfer/headless";
import { writePageContent } from "../transfer/import";
import { blocksToMarkdown, type Blocks } from "../transfer/serialize";
import { router } from "../../router";
import {
  ancestorsOf,
  isLocalWorkspace,
  whenWorkspaceOpened,
  whenWorkspaceReady,
  workspaceDoc,
  workspaceProvider,
} from "../workspace";
import { addChecklistItems, deleteChecklistItem, readChecklist, setChecklistItem } from "./checklist";
import { ToolError, type JsonSchema, type Tool } from "./protocol";
import { findProperty, isDone, matchesCondition, toReadableValue, toStoredValue, type Person } from "./values";

/** Transaction origin of agent edits: app-level undo does not track it (ADR 0015). */
export const MCP_ORIGIN = "mcp";

/** How long a tool waits for a closed doc to sync before using the local copy. */
const SYNC_WAIT_MS = 5000;
const DEFAULT_ROW_LIMIT = 100;
const MAX_MARKDOWN = 200_000;
/** How long switch_teamspace waits for the app to open the other teamspace. */
const SWITCH_TIMEOUT_MS = 15_000;

// ---------------------------------------------------------------------------
// Argument readers

function str(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== "string" || !value.trim()) throw new ToolError(`"${key}" is required and must be a string.`);
  return value.trim();
}

function optStr(args: Record<string, unknown>, key: string): string | null {
  const value = args[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new ToolError(`"${key}" must be a string.`);
  return value;
}

function optBool(args: Record<string, unknown>, key: string): boolean | null {
  const value = args[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "boolean") throw new ToolError(`"${key}" must be true or false.`);
  return value;
}

function optObject(args: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = args[key];
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new ToolError(`"${key}" must be an object.`);
  return value as Record<string, unknown>;
}

function schema(properties: Record<string, unknown>, required: string[] = []): JsonSchema {
  return { type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false };
}

// ---------------------------------------------------------------------------
// Workspace reads

async function pages(): Promise<PageMeta[]> {
  await whenWorkspaceReady();
  return readPages(workspaceDoc);
}

/** Pages hidden from agents: templates and the Trash. Archived ones are visible on request. */
function visible(all: PageMeta[], includeArchived: boolean): PageMeta[] {
  const hidden = includeArchived ? hiddenTreeIds(all) : new Set([...hiddenTreeIds(all), ...inactiveTreeIds(all)]);
  return all.filter((page) => !hidden.has(page.id));
}

function requirePage(all: PageMeta[], id: string): PageMeta {
  const page = visible(all, true).find((p) => p.id === id);
  if (!page) throw new ToolError(`No page with id "${id}". Use list_pages or search_pages to find ids.`);
  return page;
}

function isRow(all: PageMeta[], page: PageMeta): boolean {
  return page.parentId !== null && all.some((p) => p.id === page.parentId && p.kind === "database");
}

function pathOf(all: PageMeta[], page: PageMeta): string {
  return ancestorsOf(all, page)
    .map((p) => p.title || "Untitled")
    .join(" / ");
}

function people(): Person[] {
  const result = new Map<string, Person>();
  const add = (id: string | number, login: string) => {
    if (!result.has(String(id))) result.set(String(id), { id: String(id), login });
  };
  const user = useSession.getState().user;
  if (user) add(user.id, user.login);
  workspaceDoc.getMap<{ login: string }>("members").forEach((m, id) => add(id, m.login));
  const repoId = activeTeamspace()?.repoId;
  if (repoId !== undefined) {
    const store = useMembersStore.getState();
    for (const m of store.byRepo[repoId] ?? []) add(m.id, m.login);
    for (const m of Object.values(store.seen[repoId] ?? {})) add(m.id, m.login);
  }
  return [...result.values()].sort((a, b) => a.login.localeCompare(b.login));
}

function me(): string | null {
  const id = currentUserId();
  return id === "local" ? null : id;
}

function pageSummary(all: PageMeta[], page: PageMeta) {
  return {
    id: page.id,
    title: page.title || "Untitled",
    kind: page.folder ? "folder" : page.whiteboard ? "whiteboard" : page.kind,
    parentId: page.parentId,
    path: pathOf(all, page),
    ...(page.archived ? { archived: true } : {}),
    ...(page.updatedAt ? { updatedAt: new Date(page.updatedAt).toISOString() } : {}),
  };
}

// ---------------------------------------------------------------------------
// Databases

async function withDatabase<T>(databaseId: string, run: (doc: Y.Doc, properties: PropertyDefinition[], all: PageMeta[]) => T): Promise<T> {
  const all = await pages();
  const database = requirePage(all, databaseId);
  if (database.kind !== "database") throw new ToolError(`"${database.title || databaseId}" is not a database.`);
  const { doc, release } = await openSyncedDoc(docName.database(databaseId), SYNC_WAIT_MS);
  try {
    return run(doc, readProperties(doc), readPages(workspaceDoc));
  } finally {
    release();
  }
}

function describeProperty(property: PropertyDefinition) {
  const options = property.options?.length
    ? sortOptions(property.options).map((o) => ({ name: o.name, ...(o.complete ? { complete: true } : {}) }))
    : undefined;
  return { name: property.name, type: property.type, ...(options ? { options } : {}) };
}

function rowOut(row: Row, properties: PropertyDefinition[], who: Person[]) {
  const values: Record<string, unknown> = {};
  for (const property of properties) values[property.name] = toReadableValue(property, row.values[property.id], who);
  const done = isDone(properties, row.values);
  return { id: row.page.id, title: row.page.title || "Untitled", values, ...(done === null ? {} : { done }) };
}

function storedValues(properties: PropertyDefinition[], input: Record<string, unknown>, who: Person[]): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    const property = findProperty(properties, key);
    result[property.id] = toStoredValue(property, value, who, me());
  }
  return result;
}

/** Writes markdown into a new, empty page doc. */
async function fillNewPage(pageId: string, markdown: string): Promise<void> {
  if (markdown.length > MAX_MARKDOWN) throw new ToolError(`"markdown" is longer than ${MAX_MARKDOWN} characters.`);
  const blocks = headlessEditor().tryParseMarkdownToBlocks(markdown);
  // A new doc has nothing to sync; filling it needs only local state.
  const { doc, ready, release } = acquireDoc(docName.page(pageId));
  try {
    await ready;
    doc.transact(() => writePageContent(doc, blocks, new Map()), MCP_ORIGIN);
  } finally {
    release();
  }
}

// ---------------------------------------------------------------------------
// Tools

const LOCAL_NAME = "Local notes (this device only)";

function teamspaceList() {
  const { teamspaces, activeRepoId } = useSession.getState();
  return [
    { name: "local", fullName: LOCAL_NAME, active: activeRepoId === null },
    ...teamspaces.map((t) => ({ name: t.fullName, fullName: t.fullName, active: t.repoId === activeRepoId })),
  ];
}

async function describeWorkspace() {
  await whenWorkspaceReady();
  const team = activeTeamspace();
  const user = useSession.getState().user;
  return {
    teamspace: isLocalWorkspace() ? LOCAL_NAME : (team?.fullName ?? "Unknown teamspace"),
    user: user ? { id: String(user.id), login: user.login } : null,
    people: people(),
    teamspaces: teamspaceList(),
  };
}

/** Finds a teamspace by full name ("owner/repo"), repo name, or "local". Null is the local workspace. */
function findTeamspace(key: string): number | null {
  const lower = key.trim().toLowerCase();
  if (lower === "local" || lower === LOCAL_NAME.toLowerCase()) return null;
  const { teamspaces } = useSession.getState();
  const match =
    teamspaces.find((t) => t.fullName.toLowerCase() === lower) ??
    teamspaces.find((t) => t.fullName.split("/").pop()?.toLowerCase() === lower) ??
    teamspaces.find((t) => String(t.repoId) === key.trim());
  if (!match) {
    throw new ToolError(`Unknown teamspace "${key}". Teamspaces: local, ${teamspaces.map((t) => t.fullName).join(", ") || "none"}.`);
  }
  return match.repoId;
}

function readTools(): Tool[] {
  return [
    {
      name: "switch_teamspace",
      description:
        "Switches the Revia app to another teamspace (the window switches too, as with the teamspace picker); every other tool then works there. " +
        'Use the names from get_workspace, or "local" for the notes kept on this device.',
      inputSchema: schema({ teamspace: { type: "string" } }, ["teamspace"]),
      annotations: { title: "Switch teamspace", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      run: async (args) => {
        const repoId = findTeamspace(str(args, "teamspace"));
        const session = useSession.getState();
        if (session.activeRepoId !== repoId) {
          void router.navigate({ to: "/", viewTransition: false });
          session.setActive(repoId);
        }
        if (!(await whenWorkspaceOpened(repoId, SWITCH_TIMEOUT_MS))) {
          throw new ToolError("Revia did not open that teamspace in time. Try again.");
        }
        await whenWorkspaceReady();
        const provider = workspaceProvider();
        if (provider) await waitForSync(provider, SYNC_WAIT_MS);
        return describeWorkspace();
      },
    },
    {
      name: "get_workspace",
      description:
        "Describes the teamspace open in Revia: its name, the signed-in user, the people that person values can name, " +
        "and every teamspace on this device (switch with switch_teamspace). Call this first.",
      inputSchema: schema({}),
      annotations: { title: "Get workspace", readOnlyHint: true, openWorldHint: false },
      run: describeWorkspace,
    },
    {
      name: "list_pages",
      description:
        "Lists pages, folders and databases in the teamspace (not database rows; use query_rows for those). " +
        "Each entry has id, title, kind, parentId and path. Optionally only the children of one page.",
      inputSchema: schema({
        parentId: { type: "string", description: "Only list direct children of this page or folder." },
        includeArchived: { type: "boolean", description: "Include archived pages. Default false." },
        inTrash: { type: "boolean", description: "List only what is in the Trash (pages and rows moved there), for restore_page." },
      }),
      annotations: { title: "List pages", readOnlyHint: true, openWorldHint: false },
      run: async (args) => {
        const all = await pages();
        if (optBool(args, "inTrash")) {
          return { trash: all.filter(isTrashed).map((page) => ({ ...pageSummary(all, page), deletedAt: new Date(page.deletedAt!).toISOString() })) };
        }
        const parentId = optStr(args, "parentId");
        const list = visible(all, optBool(args, "includeArchived") ?? false).filter(
          (page) => !page.meeting && !isRow(all, page) && (parentId === null || page.parentId === parentId),
        );
        return { pages: list.map((page) => pageSummary(all, page)) };
      },
    },
    {
      name: "search_pages",
      description: "Searches page titles and page text. Returns matching pages with a text snippet.",
      inputSchema: schema({ query: { type: "string" }, limit: { type: "number", description: "Default 20." } }, ["query"]),
      annotations: { title: "Search pages", readOnlyHint: true, openWorldHint: false },
      run: async (args) => {
        const all = await pages();
        const limit = typeof args.limit === "number" ? Math.max(1, Math.min(100, Math.floor(args.limit))) : 20;
        const results = await searchPages(str(args, "query"), all, { limit });
        return {
          results: results.map(({ page, snippet }) => ({
            ...pageSummary(all, page),
            ...(isRow(all, page) ? { databaseId: page.parentId } : {}),
            ...(snippet ? { snippet: snippet.text } : {}),
          })),
        };
      },
    },
    {
      name: "get_page",
      description:
        "Reads a page (or a database row) as Markdown, with its checklist items and their ids (for set_checklist_item), " +
        "its child pages, and for a row its property values.",
      inputSchema: schema({ pageId: { type: "string" } }, ["pageId"]),
      annotations: { title: "Read page", readOnlyHint: true, openWorldHint: false },
      run: async (args) => {
        const all = await pages();
        const page = requirePage(all, str(args, "pageId"));
        if (page.kind === "database") {
          throw new ToolError(`"${page.title}" is a database. Use get_database and query_rows.`);
        }
        const children = visible(all, false)
          .filter((p) => p.parentId === page.id && !p.meeting)
          .map((p) => pageSummary(all, p));
        let row: ReturnType<typeof rowOut> | null = null;
        if (isRow(all, page)) {
          row = await withDatabase(page.parentId!, (doc, properties) => {
            const found = readViewRows(page.parentId!, doc).find((r) => r.page.id === page.id);
            return found ? rowOut(found, properties, people()) : null;
          });
        }
        let markdown = "";
        let checklist: ReturnType<typeof readChecklist> = [];
        if (!page.folder) {
          const { doc, release } = await openSyncedDoc(docName.page(page.id), SYNC_WAIT_MS);
          try {
            const fragment = doc.getXmlFragment("content");
            const blocks = yXmlFragmentToBlocks(headlessEditor(), fragment) as Blocks;
            const who = people();
            markdown = blocksToMarkdown(blocks, {
              pageHref: () => null,
              pageTitle: (id) => all.find((p) => p.id === id)?.title || "Untitled",
              personName: (id) => who.find((p) => p.id === id)?.login ?? id,
            });
            checklist = readChecklist(fragment);
          } finally {
            release();
          }
        }
        return {
          ...pageSummary(all, page),
          ...(row ? { databaseId: page.parentId, values: row.values, ...("done" in row ? { done: row.done } : {}) } : {}),
          markdown,
          checklist,
          children,
        };
      },
    },
    {
      name: "list_databases",
      description: "Lists the databases (boards and tables) with their properties, so you know which values query_rows and create_row accept.",
      inputSchema: schema({}),
      annotations: { title: "List databases", readOnlyHint: true, openWorldHint: false },
      run: async () => {
        const all = await pages();
        const databases = visible(all, false).filter((p) => p.kind === "database");
        // In parallel: offline, each doc waits up to SYNC_WAIT_MS for the relay.
        const result = await Promise.all(
          databases.map((database) =>
            withDatabase(database.id, (_doc, properties, current) => ({
              ...pageSummary(current, database),
              properties: properties.map(describeProperty),
            })),
          ),
        );
        return { databases: result };
      },
    },
    {
      name: "get_database",
      description: "Describes one database: its properties (with option names; status options marked complete count as done) and its views.",
      inputSchema: schema({ databaseId: { type: "string" } }, ["databaseId"]),
      annotations: { title: "Get database", readOnlyHint: true, openWorldHint: false },
      run: async (args) => {
        const id = str(args, "databaseId");
        return withDatabase(id, (doc, properties, all) => ({
          ...pageSummary(all, requirePage(all, id)),
          properties: properties.map(describeProperty),
          views: readViews(doc).map((v) => ({ name: v.name, type: v.type })),
          rowCount: readViewRows(id, doc).length,
        }));
      },
    },
    {
      name: "query_rows",
      description:
        "Lists rows (tasks, cards) of a database with their property values, in board order. " +
        'Filter with "where": property name -> value, a list of values (any of them), or null (empty). ' +
        'Options are matched by name, people by login or "me". Rows carry "done" when the database has a status property.',
      inputSchema: schema(
        {
          databaseId: { type: "string" },
          where: { type: "object", description: 'For example {"Status": ["Todo", "In progress"], "Assignee": "me"}.' },
          titleContains: { type: "string" },
          done: { type: "boolean", description: "Only rows that are done (true) or not done (false)." },
          limit: { type: "number", description: `Default ${DEFAULT_ROW_LIMIT}.` },
        },
        ["databaseId"],
      ),
      annotations: { title: "Query rows", readOnlyHint: true, openWorldHint: false },
      run: async (args) => {
        const id = str(args, "databaseId");
        const where = optObject(args, "where");
        const titleContains = optStr(args, "titleContains")?.toLowerCase() ?? null;
        const done = optBool(args, "done");
        const limit = typeof args.limit === "number" ? Math.max(1, Math.floor(args.limit)) : DEFAULT_ROW_LIMIT;
        return withDatabase(id, (doc, properties) => {
          const who = people();
          const conditions = Object.entries(where).map(([key, value]) => ({ property: findProperty(properties, key), value }));
          const matching = readViewRows(id, doc).filter(
            (row) =>
              (titleContains === null || row.page.title.toLowerCase().includes(titleContains)) &&
              (done === null || isDone(properties, row.values) === done) &&
              conditions.every(({ property, value }) => matchesCondition(property, row.values[property.id], value, who, me())),
          );
          return { total: matching.length, rows: matching.slice(0, limit).map((row) => rowOut(row, properties, who)) };
        });
      },
    },
  ];
}

function writeTools(): Tool[] {
  return [
    {
      name: "create_row",
      description:
        "Adds a row (task, card) to a database. Values are keyed by property name; options by name, people by login or \"me\". " +
        "Optional Markdown becomes the row's page content.",
      inputSchema: schema(
        {
          databaseId: { type: "string" },
          title: { type: "string" },
          values: { type: "object" },
          markdown: { type: "string" },
        },
        ["databaseId", "title"],
      ),
      annotations: { title: "Create row", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      run: async (args) => {
        const databaseId = str(args, "databaseId");
        const title = str(args, "title");
        const markdown = optStr(args, "markdown");
        const row = await withDatabase(databaseId, (doc, properties) => {
          const who = people();
          const values = storedValues(properties, optObject(args, "values"), who);
          let id = "";
          workspaceDoc.transact(() => {
            doc.transact(() => {
              id = createRow(databaseId, doc, { values });
              updatePage(workspaceDoc, id, { title });
            }, MCP_ORIGIN);
          }, MCP_ORIGIN);
          const created = readViewRows(databaseId, doc).find((r) => r.page.id === id);
          return created ? rowOut(created, properties, who) : { id, title };
        });
        if (markdown) await fillNewPage(row.id, markdown);
        return row;
      },
    },
    {
      name: "update_row",
      description:
        'Changes a row\'s title and/or property values, for example {"Status": "Done"}. null clears a value. Other values stay as they are.',
      inputSchema: schema({ rowId: { type: "string" }, title: { type: "string" }, values: { type: "object" } }, ["rowId"]),
      annotations: { title: "Update row", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      run: async (args) => {
        const all = await pages();
        const page = requirePage(all, str(args, "rowId"));
        if (!isRow(all, page)) throw new ToolError(`"${page.title || page.id}" is not a database row.`);
        const databaseId = page.parentId!;
        const title = optStr(args, "title");
        return withDatabase(databaseId, (doc, properties) => {
          const who = people();
          const values = storedValues(properties, optObject(args, "values"), who);
          const writer = valueWriter();
          if (title !== null && title.trim() && title !== page.title) {
            workspaceDoc.transact(() => updatePage(workspaceDoc, page.id, { title: title.trim() }), MCP_ORIGIN);
          }
          doc.transact(() => {
            for (const [propertyId, value] of Object.entries(values)) setValue(doc, page.id, propertyId, value, writer);
          }, MCP_ORIGIN);
          const updated = readViewRows(databaseId, doc).find((r) => r.page.id === page.id);
          return updated ? rowOut(updated, properties, who) : { id: page.id };
        });
      },
    },
    {
      name: "set_checklist_item",
      description: "Checks or unchecks a checklist item on a page. Item ids come from get_page.",
      inputSchema: schema({ pageId: { type: "string" }, itemId: { type: "string" }, checked: { type: "boolean" } }, [
        "pageId",
        "itemId",
        "checked",
      ]),
      annotations: { title: "Check item", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      run: async (args) => {
        const all = await pages();
        const page = requirePage(all, str(args, "pageId"));
        const checked = optBool(args, "checked");
        if (checked === null) throw new ToolError(`"checked" is required.`);
        const { doc, release } = await openSyncedDoc(docName.page(page.id), SYNC_WAIT_MS);
        try {
          return setChecklistItem(doc.getXmlFragment("content"), str(args, "itemId"), checked, MCP_ORIGIN);
        } finally {
          release();
        }
      },
    },
    {
      name: "add_checklist_items",
      description: "Adds unchecked checklist items to a page: at the end, or after the block with id afterId. Returns the new items with their ids.",
      inputSchema: schema(
        { pageId: { type: "string" }, items: { type: "array", items: { type: "string" } }, afterId: { type: "string" } },
        ["pageId", "items"],
      ),
      annotations: { title: "Add checklist items", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      run: async (args) => {
        const all = await pages();
        const page = requirePage(all, str(args, "pageId"));
        if (page.kind === "database" || page.folder || page.whiteboard) throw new ToolError(`"${page.title}" has no page content.`);
        const items = Array.isArray(args.items) ? args.items.filter((t): t is string => typeof t === "string" && t.trim() !== "") : [];
        if (items.length === 0) throw new ToolError(`"items" needs at least one non-empty string.`);
        const { doc, release } = await openSyncedDoc(docName.page(page.id), SYNC_WAIT_MS);
        try {
          return { added: addChecklistItems(doc.getXmlFragment("content"), items, optStr(args, "afterId"), MCP_ORIGIN) };
        } finally {
          release();
        }
      },
    },
    {
      name: "create_page",
      description:
        "Creates a page, optionally inside another page or folder, with Markdown content (\"- [ ] item\" makes checklist items). " +
        "To add a task to a database use create_row instead.",
      inputSchema: schema({ title: { type: "string" }, parentId: { type: "string" }, markdown: { type: "string" } }, ["title"]),
      annotations: { title: "Create page", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      run: async (args) => {
        const all = await pages();
        const parentId = optStr(args, "parentId");
        if (parentId !== null) {
          const parent = requirePage(all, parentId);
          if (parent.kind === "database") throw new ToolError(`"${parent.title}" is a database; use create_row.`);
          if (parent.whiteboard) throw new ToolError(`"${parent.title}" is a whiteboard and cannot hold pages.`);
        }
        let id = "";
        workspaceDoc.transact(() => {
          id = createPage(workspaceDoc, { title: str(args, "title"), parentId, kind: "page", createdBy: currentUserId() });
        }, MCP_ORIGIN);
        const markdown = optStr(args, "markdown");
        if (markdown) await fillNewPage(id, markdown);
        return pageSummary(readPages(workspaceDoc), requirePage(readPages(workspaceDoc), id));
      },
    },
  ];
}

function removeTools(): Tool[] {
  const editWorkspace = (fn: () => void) => workspaceDoc.transact(fn, MCP_ORIGIN);
  return [
    {
      name: "archive_page",
      description: "Archives a page, folder, database or database row with everything inside it. It leaves the sidebar and views; restore_page brings it back.",
      inputSchema: schema({ pageId: { type: "string" } }, ["pageId"]),
      annotations: { title: "Archive", readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      run: async (args) => {
        const all = await pages();
        const page = requirePage(all, str(args, "pageId"));
        if (!page.archived) editWorkspace(() => updatePage(workspaceDoc, page.id, { archived: true }));
        return { ...pageSummary(readPages(workspaceDoc), requirePage(readPages(workspaceDoc), page.id)), archived: true };
      },
    },
    {
      name: "move_to_trash",
      description:
        "Moves a page, folder, database or database row (with everything inside it) to the Trash. " +
        "It can be restored with restore_page until the teamspace's Trash period ends; then it is deleted for good.",
      inputSchema: schema({ pageId: { type: "string" } }, ["pageId"]),
      annotations: { title: "Move to Trash", readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      run: async (args) => {
        const all = await pages();
        const page = requirePage(all, str(args, "pageId"));
        editWorkspace(() => trashPage(workspaceDoc, page.id, { by: currentUserId(), at: Date.now() }));
        return { id: page.id, title: page.title || "Untitled", inTrash: true };
      },
    },
    {
      name: "restore_page",
      description: "Takes a page out of the Trash or the Archive. Ids of trashed pages come from list_pages with inTrash.",
      inputSchema: schema({ pageId: { type: "string" } }, ["pageId"]),
      annotations: { title: "Restore", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      run: async (args) => {
        const all = await pages();
        const id = str(args, "pageId");
        const page = all.find((p) => p.id === id);
        if (!page) throw new ToolError(`No page with id "${id}".`);
        if (isTrashed(page)) editWorkspace(() => restoreFromTrash(workspaceDoc, id));
        else if (page.archived) editWorkspace(() => restoreFromArchive(workspaceDoc, id));
        else if (trashedTreeIds(all).has(id)) throw new ToolError("This page is inside a trashed page; restore that one instead.");
        const now = readPages(workspaceDoc);
        const after = now.find((p) => p.id === id)!;
        return { ...pageSummary(now, after), inTrash: isTrashed(after), archived: after.archived };
      },
    },
    {
      name: "delete_checklist_item",
      description: "Removes a checklist item (and anything nested under it) from a page. Item ids come from get_page.",
      inputSchema: schema({ pageId: { type: "string" }, itemId: { type: "string" } }, ["pageId", "itemId"]),
      annotations: { title: "Delete checklist item", readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      run: async (args) => {
        const all = await pages();
        const page = requirePage(all, str(args, "pageId"));
        const { doc, release } = await openSyncedDoc(docName.page(page.id), SYNC_WAIT_MS);
        try {
          return { removed: deleteChecklistItem(doc.getXmlFragment("content"), str(args, "itemId"), MCP_ORIGIN) };
        } finally {
          release();
        }
      },
    },
  ];
}

/**
 * The tools offered: reading always; creating and changing with `allowWrites`; archiving,
 * trashing and restoring also need `allowRemoval`. Nothing deletes permanently.
 */
export function mcpTools(opts: { allowWrites: boolean; allowRemoval: boolean }): Tool[] {
  if (!opts.allowWrites) return readTools();
  return opts.allowRemoval ? [...readTools(), ...writeTools(), ...removeTools()] : [...readTools(), ...writeTools()];
}
