/** What the MCP tools share: the open teamspace, its pages and people, and opening docs. */
import {
  docName,
  hiddenTreeIds,
  inactiveTreeIds,
  readPages,
  readProperties,
  sortByRank,
  type PageMeta,
  type PropertyDefinition,
} from "@revia/core";
import type * as Y from "yjs";
import { isSyncedLocally } from "../background-sync";
import { acquireDoc, waitForSync } from "../docs";
import { useMembersStore } from "../members";
import { pageLinkOf } from "../page-link";
import { activeTeamspace, currentUserId, useSession } from "../session";
import { toWebLink } from "../web-link";
import { ancestorsOf, whenWorkspaceOpened, whenWorkspaceReady, workspaceDoc, workspaceProvider } from "../workspace";
import { ToolError, type JsonSchema, type ValueSchema } from "./args";
import type { ToolAnnotations } from "./protocol";
import type { Person } from "./values";

/** Transaction origin of agent edits: the user's undo does not track it (ADR 0015, 0021). */
export const MCP_ORIGIN = "mcp";

/** How long a tool waits for a closed doc to sync before using the local copy. */
export const SYNC_WAIT_MS = 5000;
/** How long a tool waits for the app to open the teamspace (at startup, or after a switch). */
export const OPEN_TIMEOUT_MS = 15_000;
/** How long an edited doc stays open to upload the edit when it was not synced yet. */
const UPLOAD_WAIT_MS = 60_000;

// ---------------------------------------------------------------------------
// Tool definitions

export function schema(properties: Record<string, ValueSchema>, required: string[] = []): JsonSchema {
  return { type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false };
}

export const READ: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };
/** Adds something new on every call. */
export const ADD: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
/** Calling it twice leaves the same state. */
export const SET: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
export const REMOVE: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

/** Why a removal does not work while the settings forbid it. */
export const REMOVAL_OFF =
  'Archiving and deleting by agents are turned off. Ask the user to turn on "Allow archiving and Trash" in Revia: Settings > AI agents.';

export type Args = Record<string, unknown>;

/** A required string that is not blank. Types were checked against the schema already. */
export function str(args: Args, key: string): string {
  const value = args[key];
  if (typeof value !== "string" || !value.trim()) throw new ToolError(`"${key}" must not be empty.`);
  return value.trim();
}

export const optStr = (args: Args, key: string) => (args[key] as string | undefined) ?? null;
export const optBool = (args: Args, key: string) => (args[key] as boolean | undefined) ?? null;
export const optObject = (args: Args, key: string) => (args[key] as Record<string, unknown> | undefined) ?? {};

/** A whole number within limits, or the default. */
export function count(args: Args, key: string, fallback: number, max: number, min = 1): number {
  const value = args[key];
  return typeof value === "number" ? Math.max(min, Math.min(max, Math.floor(value))) : fallback;
}

// ---------------------------------------------------------------------------
// Pages

let syncedWorkspace: Y.Doc | null = null;

/**
 * The pages of the open teamspace. While the app starts there is only an empty placeholder
 * workspace, and a tool must neither read nor write that, so this waits for the real one,
 * and once per opened workspace for its first sync.
 */
export async function pages(): Promise<PageMeta[]> {
  if (!(await whenWorkspaceOpened(useSession.getState().activeRepoId, OPEN_TIMEOUT_MS))) {
    throw new ToolError("Revia is still opening the teamspace. Try again in a moment.");
  }
  await whenWorkspaceReady();
  const provider = workspaceProvider();
  if (provider && syncedWorkspace !== workspaceDoc) {
    const doc = workspaceDoc;
    await waitForSync(provider, SYNC_WAIT_MS);
    if (doc === workspaceDoc) syncedWorkspace = doc;
    // The user switched teamspaces meanwhile.
    else return pages();
  }
  return readPages(workspaceDoc);
}

/** Pages hidden from agents: templates and the Trash. Archived ones are visible on request. */
export function visible(all: PageMeta[], includeArchived: boolean): PageMeta[] {
  const hidden = includeArchived ? hiddenTreeIds(all) : new Set([...hiddenTreeIds(all), ...inactiveTreeIds(all)]);
  return all.filter((page) => !hidden.has(page.id));
}

/**
 * Pages in sidebar order: siblings by rank, each followed by the pages inside it. A page
 * whose parent is not in the list counts as a top-level one.
 */
export function treeOrder(list: PageMeta[]): PageMeta[] {
  const ids = new Set(list.map((page) => page.id));
  const children = new Map<string | null, PageMeta[]>();
  for (const page of sortByRank(list)) {
    const parentId = page.parentId !== null && ids.has(page.parentId) ? page.parentId : null;
    const siblings = children.get(parentId);
    if (siblings) siblings.push(page);
    else children.set(parentId, [page]);
  }
  const result: PageMeta[] = [];
  const visit = (parentId: string | null) => {
    for (const page of children.get(parentId) ?? []) {
      result.push(page);
      visit(page.id);
    }
  };
  visit(null);
  return result;
}

export function requirePage(all: PageMeta[], id: string): PageMeta {
  const page = visible(all, true).find((p) => p.id === id);
  if (!page) throw new ToolError(`No page with id "${id}". Use list_pages or search_pages to find ids.`);
  return page;
}

/** A page with editor content: not a database, folder or whiteboard. */
export function requireContentPage(all: PageMeta[], id: string): PageMeta {
  const page = requirePage(all, id);
  const kind = kindOf(page);
  if (kind !== "page") throw new ToolError(`"${page.title || id}" is a ${kind} and has no text to edit.`);
  return page;
}

/** A page that can hold pages; null is the top level. */
export function requireParent(all: PageMeta[], id: string): PageMeta {
  const parent = requirePage(all, id);
  if (parent.kind === "database") throw new ToolError(`"${parent.title}" is a database; its rows are made with create_row.`);
  if (parent.whiteboard) throw new ToolError(`"${parent.title}" is a whiteboard and cannot hold pages.`);
  return parent;
}

export function isRow(all: PageMeta[], page: PageMeta): boolean {
  return page.parentId !== null && all.some((p) => p.id === page.parentId && p.kind === "database");
}

function kindOf(page: PageMeta): string {
  return page.folder ? "folder" : page.whiteboard ? "whiteboard" : page.kind;
}

export function pageSummary(all: PageMeta[], page: PageMeta) {
  return {
    id: page.id,
    title: page.title || "Untitled",
    kind: kindOf(page),
    parentId: page.parentId,
    path: ancestorsOf(all, page)
      .map((p) => p.title || "Untitled")
      .join(" / "),
    ...(page.archived ? { archived: true } : {}),
    ...(page.updatedAt ? { updatedAt: new Date(page.updatedAt).toISOString() } : {}),
  };
}

/** The clickable link to a page, as `{ url }`; empty in local notes, which have no links. */
export function urlOf(pageId: string): { url?: string } {
  const link = pageLinkOf(pageId);
  return link ? { url: toWebLink(link) } : {};
}

/** For lists: one pattern instead of a long link per entry. */
export function urlPattern(): { urlPattern?: string } {
  const { url } = urlOf("PAGE_ID");
  return url ? { urlPattern: url.replace("PAGE_ID", "{id}") } : {};
}

export function people(): Person[] {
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

export function me(): string | null {
  const id = currentUserId();
  return id === "local" ? null : id;
}

// ---------------------------------------------------------------------------
// Docs

/**
 * Opens a doc, runs `run` on it and closes it again. A read skips waiting for the relay
 * when the background sync already has the doc's latest version; a write always waits,
 * because option lists and filters are replaced as a whole and must not start from an old
 * copy. Offline there is nothing to wait for. An edit made before the doc synced keeps it
 * open until it has uploaded.
 */
export async function withDoc<T>(name: string, mode: "read" | "write", run: (doc: Y.Doc) => T): Promise<T> {
  const workspace = workspaceDoc;
  const { doc, ready, handle, release } = acquireDoc(name);
  try {
    await ready;
    const provider = handle().provider;
    const online = workspaceProvider()?.wsconnected === true;
    if (provider && online && !(mode === "read" && isSyncedLocally(name))) await waitForSync(provider, SYNC_WAIT_MS);
    // A switch destroys every open doc; an edit made now would be lost.
    if (workspace !== workspaceDoc) throw new ToolError("The open teamspace changed during the call, so nothing was done. Try again.");
    return run(doc);
  } finally {
    const provider = handle().provider;
    if (mode === "write" && provider && !provider.synced) void waitForSync(provider, UPLOAD_WAIT_MS).then(() => release());
    else release();
  }
}

export async function withDatabase<T>(
  databaseId: string,
  mode: "read" | "write",
  run: (doc: Y.Doc, properties: PropertyDefinition[], all: PageMeta[]) => T,
): Promise<T> {
  const database = requirePage(await pages(), databaseId);
  if (database.kind !== "database") throw new ToolError(`"${database.title || databaseId}" is not a database. Use list_databases to find one.`);
  return withDoc(docName.database(databaseId), mode, (doc) => run(doc, readProperties(doc), readPages(workspaceDoc)));
}

/** Runs edits of the page tree and a database as agent edits. */
export function agentEdit(doc: Y.Doc | null, edit: () => void): void {
  workspaceDoc.transact(() => {
    if (doc) doc.transact(edit, MCP_ORIGIN);
    else edit();
  }, MCP_ORIGIN);
}
