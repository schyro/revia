/**
 * The MCP tools (ADR 0015). They act on the teamspace open in the app, through the same
 * helpers the UI uses, and validate what they read with the `@revia/core` schemas. This
 * file has the workspace and page tree tools; see content-tools.ts and database-tools.ts.
 */
import {
  createPage,
  descendantIds,
  isTrashed,
  movePage,
  readPages,
  restoreFromArchive,
  restoreFromTrash,
  sortByRank,
  trashPage,
  trashedTreeIds,
  updatePage,
} from "@revia/core";
import { router } from "../../router";
import { searchPages } from "../search";
import { activeTeamspace, currentUserId, useSession } from "../session";
import { isLocalWorkspace, whenWorkspaceOpened, workspaceDoc } from "../workspace";
import { ToolError } from "./args";
import { contentRemovalTools, contentTools, fillNewPage, parseMarkdown, readContent } from "./content-tools";
import {
  ADD,
  agentEdit,
  count,
  isRow,
  OPEN_TIMEOUT_MS,
  optBool,
  optStr,
  pages,
  pageSummary,
  people,
  READ,
  REMOVAL_OFF,
  REMOVE,
  requirePage,
  requireParent,
  schema,
  SET,
  str,
  treeOrder,
  urlOf,
  urlPattern,
  visible,
} from "./context";
import { databaseReadTools, databaseWriteTools, placeRow, readRow } from "./database-tools";
import { readPageImages } from "./images";
import type { Tool } from "./protocol";

const LOCAL_NAME = "Local notes (this device only)";

function teamspaceList() {
  const { teamspaces, activeRepoId } = useSession.getState();
  return [
    { name: "local", fullName: LOCAL_NAME, active: activeRepoId === null },
    ...teamspaces.map((t) => ({ name: t.fullName, fullName: t.fullName, active: t.repoId === activeRepoId })),
  ];
}

async function describeWorkspace() {
  await pages();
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
      name: "get_workspace",
      description:
        "Describes the teamspace open in Revia: its name, the signed-in user, the people that person values can name, " +
        "and every teamspace on this device (switch with switch_teamspace).",
      inputSchema: schema({}),
      annotations: { title: "Get workspace", ...READ },
      run: describeWorkspace,
    },
    {
      name: "switch_teamspace",
      description:
        "Switches the Revia app to another teamspace (the window switches too, as with the teamspace picker); every other tool then works there. The user sees the switch, so only do it when the task needs it. " +
        'Use the names from get_workspace, or "local" for the notes kept on this device.',
      inputSchema: schema({ teamspace: { type: "string" } }, ["teamspace"]),
      annotations: { title: "Switch teamspace", ...SET },
      run: async (args) => {
        const repoId = findTeamspace(str(args, "teamspace"));
        const session = useSession.getState();
        if (session.activeRepoId !== repoId) {
          void router.navigate({ to: "/" });
          session.setActive(repoId);
        }
        if (!(await whenWorkspaceOpened(repoId, OPEN_TIMEOUT_MS))) {
          throw new ToolError("Revia did not open that teamspace in time. Try again.");
        }
        return describeWorkspace();
      },
    },
    {
      name: "list_pages",
      description:
        "Lists pages, folders and databases in the teamspace (not database rows; use query_rows for those). " +
        "In sidebar order, each page followed by the pages inside it. Each entry has id, title, kind, parentId and path. Optionally only the children of one page.",
      inputSchema: schema({
        parentId: { type: "string", description: "Only list direct children of this page or folder." },
        includeArchived: { type: "boolean", description: "Include archived pages. Default false." },
        inTrash: { type: "boolean", description: "List only what is in the Trash (pages and rows moved there), for restore_page." },
      }),
      annotations: { title: "List pages", ...READ },
      run: async (args) => {
        const all = await pages();
        if (optBool(args, "inTrash")) {
          return { trash: all.filter(isTrashed).map((page) => ({ ...pageSummary(all, page), deletedAt: new Date(page.deletedAt!).toISOString() })) };
        }
        const parentId = optStr(args, "parentId");
        const list = treeOrder(visible(all, optBool(args, "includeArchived") ?? false)).filter(
          (page) => !page.meeting && !isRow(all, page) && (parentId === null || page.parentId === parentId),
        );
        return { pages: list.map((page) => pageSummary(all, page)), ...urlPattern() };
      },
    },
    {
      name: "search_pages",
      description: "Searches page titles and page text. Returns matching pages with a text snippet.",
      inputSchema: schema({ query: { type: "string" }, limit: { type: "number", description: "Default 20." } }, ["query"]),
      annotations: { title: "Search pages", ...READ },
      run: async (args) => {
        const all = await pages();
        const limit = count(args, "limit", 20, 100);
        const results = await searchPages(str(args, "query"), all, { limit });
        return {
          results: results.map(({ page, snippet }) => ({
            ...pageSummary(all, page),
            ...(isRow(all, page) ? { databaseId: page.parentId } : {}),
            ...(snippet ? { snippet: snippet.text } : {}),
          })),
          ...urlPattern(),
        };
      },
    },
    {
      name: "get_page",
      description:
        "Reads a page or database row as Markdown, with its checklist items and their ids, its child pages, and for a row its property values. " +
        "Set includeBlocks to get the content as blocks with their ids instead, for editing with edit_page, replace_blocks or move_blocks; a checklist item's id is its block's. " +
        "Images show as references such as revia-asset:...; see them with get_image.",
      inputSchema: schema(
        { pageId: { type: "string" }, includeBlocks: { type: "boolean", description: "Default false." } },
        ["pageId"],
      ),
      annotations: { title: "Read page", ...READ },
      run: async (args) => {
        const all = await pages();
        const page = requirePage(all, str(args, "pageId"));
        if (page.kind === "database") throw new ToolError(`"${page.title}" is a database. Use get_database and query_rows.`);
        const children = sortByRank(visible(all, false))
          .filter((p) => p.parentId === page.id && !p.meeting)
          .map((p) => pageSummary(all, p));
        const [row, content] = await Promise.all([readRow(all, page), readContent(all, page, optBool(args, "includeBlocks") ?? false)]);
        return {
          ...pageSummary(all, page),
          ...urlOf(page.id),
          ...(row ? { databaseId: page.parentId, values: row.values, ...("done" in row ? { done: row.done } : {}) } : {}),
          ...content,
          children,
        };
      },
    },
    {
      name: "get_image",
      description: "Shows images that are on a page, row or whiteboard, such as the screenshots in a task. Give image for one or images for several. Large images are scaled down.",
      inputSchema: schema(
        {
          pageId: { type: "string" },
          image: { type: "string", description: "The reference get_page shows: revia-asset:... or revia-local-image:..." },
          images: { type: "array", items: { type: "string" }, description: "Several references at once. Ones that do not fit in one answer are listed, to ask for again." },
        },
        ["pageId"],
      ),
      annotations: { title: "View image", ...READ },
      run: async (args) => {
        const one = optStr(args, "image");
        const references = [...new Set([...(one ? [one] : []), ...((args.images as string[] | undefined) ?? [])])];
        if (references.length === 0) throw new ToolError(`Give "image" or "images".`);
        return readPageImages(requirePage(await pages(), str(args, "pageId")), references);
      },
    },
    ...databaseReadTools(),
  ];
}

function writeTools(allowRemoval: boolean): Tool[] {
  return [
    ...databaseWriteTools(),
    {
      name: "create_page",
      description:
        'Creates a page, optionally inside another page or folder, with Markdown content ("- [ ] item" makes checklist items), or a folder. ' +
        "To add a task to a database use create_row instead.",
      inputSchema: schema(
        {
          title: { type: "string" },
          parentId: { type: "string", description: "Page or folder to put it in. Default: the top level." },
          markdown: { type: "string" },
          icon: { type: "string", description: "An emoji." },
          folder: { type: "boolean", description: "Create a folder, which only holds pages and has no text." },
        },
        ["title"],
      ),
      annotations: { title: "Create page", ...ADD },
      run: async (args) => {
        const all = await pages();
        const title = str(args, "title");
        const parentId = optStr(args, "parentId");
        const folder = optBool(args, "folder") ?? false;
        const markdown = optStr(args, "markdown");
        if (parentId !== null) requireParent(all, parentId);
        if (folder && markdown?.trim()) throw new ToolError("A folder has no text. Leave out markdown, or create a page.");
        const blocks = markdown?.trim() ? parseMarkdown(markdown, all) : null;
        let id = "";
        agentEdit(null, () => {
          id = createPage(workspaceDoc, { title, parentId, kind: "page", createdBy: currentUserId(), icon: optStr(args, "icon") ?? undefined, folder });
        });
        if (blocks) await fillNewPage(id, blocks);
        const now = readPages(workspaceDoc);
        return { ...pageSummary(now, requirePage(now, id)), ...urlOf(id) };
      },
    },
    {
      name: "update_page",
      description: "Renames a page, folder, database or row, or changes its icon. To change the text use replace_text, insert_content, replace_blocks or edit_page.",
      inputSchema: schema(
        { pageId: { type: "string" }, title: { type: "string" }, icon: { type: ["string", "null"], description: "An emoji; null removes the icon." } },
        ["pageId"],
      ),
      annotations: { title: "Update page", ...SET },
      run: async (args) => {
        const page = requirePage(await pages(), str(args, "pageId"));
        if (args.title === undefined && args.icon === undefined) throw new ToolError(`Give "title", "icon" or both.`);
        const patch = {
          ...(args.title === undefined ? {} : { title: str(args, "title") }),
          // A built-in icon would win over the emoji.
          ...(args.icon === undefined ? {} : { icon: optStr(args, "icon") || undefined, iconName: undefined, color: undefined }),
        };
        agentEdit(null, () => updatePage(workspaceDoc, page.id, patch));
        const now = readPages(workspaceDoc);
        return { ...pageSummary(now, requirePage(now, page.id)), ...urlOf(page.id) };
      },
    },
    {
      name: "move_page",
      description:
        "Moves a page, folder or database into another page or folder (parentId, null for the top level) and/or next to a page there. " +
        "A database row can only be reordered within its database (beforeId, afterId or position); to move a card to another board column change its status with update_row.",
      inputSchema: schema(
        {
          pageId: { type: "string" },
          parentId: { type: ["string", "null"], description: "Left out: the parent of beforeId or afterId, else unchanged." },
          beforeId: { type: "string" },
          afterId: { type: "string" },
          position: { type: "string", enum: ["end", "start"], description: "Rows only; default end." },
        },
        ["pageId"],
      ),
      annotations: { title: "Move page", ...SET },
      run: async (args) => {
        const all = await pages();
        const page = requirePage(all, str(args, "pageId"));
        const beforeId = optStr(args, "beforeId");
        const afterId = optStr(args, "afterId");
        const anchorId = afterId ?? beforeId;
        if (beforeId && afterId) throw new ToolError(`Use either "afterId" or "beforeId", not both.`);
        if (anchorId === page.id) throw new ToolError("A page cannot be placed next to itself.");
        if (isRow(all, page)) {
          if (args.parentId !== undefined && args.parentId !== page.parentId) throw new ToolError("A row cannot leave its database.");
          if (!anchorId && args.position === undefined) throw new ToolError(`Give "beforeId", "afterId" or "position".`);
          await placeRow(page.parentId!, page.id, args);
        } else {
          if (page.meeting) throw new ToolError("Meetings are listed by date and cannot be moved.");
          if (args.position !== undefined) throw new ToolError(`"position" is for database rows; use beforeId or afterId.`);
          const anchor = anchorId ? requirePage(all, anchorId) : null;
          if (args.parentId === undefined && !anchor) throw new ToolError(`Give "parentId", "beforeId" or "afterId".`);
          const parentId = args.parentId === undefined ? anchor!.parentId : optStr(args, "parentId");
          if (parentId !== null) requireParent(all, parentId);
          if (anchor && anchor.parentId !== parentId) throw new ToolError(`"${anchor.title}" is not directly inside that parent.`);
          if (parentId === page.id || (parentId !== null && descendantIds(all, page.id).has(parentId))) {
            throw new ToolError("A page cannot be moved into itself or a page inside it.");
          }
          agentEdit(null, () => movePage(workspaceDoc, page.id, { parentId, beforeId, afterId }));
        }
        const now = readPages(workspaceDoc);
        return pageSummary(now, requirePage(now, page.id));
      },
    },
    ...contentTools(allowRemoval),
  ];
}

function removeTools(): Tool[] {
  return [
    {
      name: "archive_page",
      description: "Archives a page, folder, database or database row with everything inside it. It leaves the sidebar and views; restore_page brings it back.",
      inputSchema: schema({ pageId: { type: "string" } }, ["pageId"]),
      annotations: { title: "Archive", ...REMOVE },
      run: async (args) => {
        const all = await pages();
        const page = requirePage(all, str(args, "pageId"));
        if (!page.archived) agentEdit(null, () => updatePage(workspaceDoc, page.id, { archived: true }));
        return { ...pageSummary(readPages(workspaceDoc), requirePage(readPages(workspaceDoc), page.id)), archived: true };
      },
    },
    {
      name: "move_to_trash",
      description:
        "Moves a page, folder, database or database row (with everything inside it) to the Trash. " +
        "It can be restored with restore_page until the teamspace's Trash period ends; then it is deleted for good.",
      inputSchema: schema({ pageId: { type: "string" } }, ["pageId"]),
      annotations: { title: "Move to Trash", ...REMOVE },
      run: async (args) => {
        const all = await pages();
        const page = requirePage(all, str(args, "pageId"));
        agentEdit(null, () => trashPage(workspaceDoc, page.id, { by: currentUserId(), at: Date.now() }));
        return { id: page.id, title: page.title || "Untitled", inTrash: true };
      },
    },
    {
      name: "restore_page",
      description: "Takes a page out of the Trash or the Archive. Ids of trashed pages come from list_pages with inTrash.",
      inputSchema: schema({ pageId: { type: "string" } }, ["pageId"]),
      annotations: { title: "Restore", ...SET },
      run: async (args) => {
        const all = await pages();
        const id = str(args, "pageId");
        const page = all.find((p) => p.id === id);
        if (!page) throw new ToolError(`No page with id "${id}".`);
        if (isTrashed(page)) agentEdit(null, () => restoreFromTrash(workspaceDoc, id));
        else if (page.archived) agentEdit(null, () => restoreFromArchive(workspaceDoc, id));
        else if (trashedTreeIds(all).has(id)) throw new ToolError("This page is inside a trashed page; restore that one instead.");
        const now = readPages(workspaceDoc);
        const after = now.find((p) => p.id === id)!;
        return { ...pageSummary(now, after), inTrash: isTrashed(after), archived: after.archived };
      },
    },
    ...contentRemovalTools(),
  ];
}

const WRITES_OFF = 'Changes by agents are turned off. Ask the user to turn on "Allow changes" in Revia: Settings > AI agents.';

/**
 * All tools: reading always; creating and changing with `allowWrites`; archiving, trashing,
 * restoring and deleting content also need `allowRemoval`. The ones that are turned off are
 * marked `disabled`, so an agent that still calls one learns why it does not work.
 */
export function mcpTools(opts: { allowWrites: boolean; allowRemoval: boolean }): Tool[] {
  const off = (tools: Tool[], reason: string | false) => (reason ? tools.map((tool) => ({ ...tool, disabled: reason })) : tools);
  return [
    ...readTools(),
    ...off(writeTools(opts.allowRemoval), !opts.allowWrites && WRITES_OFF),
    ...off(removeTools(), !opts.allowWrites ? WRITES_OFF : !opts.allowRemoval && REMOVAL_OFF),
  ];
}
