/** MCP tools that read and edit page content. */
import { invoke } from "@tauri-apps/api/core";
import { docName, readElements, type PageMeta } from "@revia/core";
import * as Y from "yjs";
import { acquireDoc, syncTarget } from "../docs";
import { saveLocalImage } from "../local-images";
import { parsePageLink } from "../page-link";
import { activeTeamspace } from "../session";
import { saveTeamImage } from "../team-images";
import { writePageContent } from "../transfer/import";
import type { HeadlessBlock } from "../transfer/headless";
import { isLocalWorkspace } from "../workspace";
import { agentContentEdit, undoAgentEdit } from "./agent-history";
import { ToolError } from "./args";
import { addChecklistItems, deleteChecklistItem, readChecklist, setChecklistItem } from "./checklist";
import {
  agentContext,
  contentVersion,
  deleteBlocks,
  insertBlocks,
  markdownBlocks,
  moveBlocks,
  readBlocks,
  readMarkdown,
  replaceBlocks,
  replaceText,
  requireVersion,
  storedImages,
  type BlockEntry,
  type InsertPlace,
  type MarkdownLinks,
} from "./content";
import { ADD, MCP_ORIGIN, optBool, optStr, pages, people, REMOVAL_OFF, REMOVE, requireContentPage, schema, SET, str, urlOf, withDoc, type Args } from "./context";
import { whiteboardImages } from "./images";
import type { Tool } from "./protocol";

const MAX_MARKDOWN = 200_000;
const MAX_EDITS = 100;

const VERSION = {
  type: "string",
  description: "Optional: the version get_page returned. The edit is refused if the page changed since.",
} as const;
const PAGE_ID = { type: "string", description: "Id of a page or database row." } as const;
const BLOCK_IDS = { type: "array", items: { type: "string" } } as const;
const PLACE = {
  position: { type: "string", enum: ["end", "start"], description: "Of the page. Ignored with afterId or beforeId." },
  afterId: { type: "string", description: "Put it after this block (ids: get_page with includeBlocks)." },
  beforeId: { type: "string", description: "Put it before this block." },
} as const;

function links(all: PageMeta[]): MarkdownLinks {
  const who = people();
  const repoId = activeTeamspace()?.repoId;
  return {
    pageOf: (href) => {
      const link = parsePageLink(href);
      return link && link.repoId === repoId && all.some((p) => p.id === link.pageId) ? link.pageId : null;
    },
    personOf: (login) => who.find((p) => p.login.toLowerCase() === login.toLowerCase())?.id ?? null,
  };
}

function serializer(all: PageMeta[]) {
  const who = people();
  return agentContext({
    pageHref: (id) => urlOf(id).url ?? null,
    pageTitle: (id) => all.find((p) => p.id === id)?.title || "Untitled",
    personName: (id) => who.find((p) => p.id === id)?.login ?? id,
  });
}

/** Parses agent Markdown; throws before anything is written when it is unusable. */
export function parseMarkdown(markdown: string, all: PageMeta[], images?: ReadonlySet<string>): HeadlessBlock[] {
  if (markdown.length > MAX_MARKDOWN) throw new ToolError(`"markdown" is longer than ${MAX_MARKDOWN} characters.`);
  const blocks = markdownBlocks(markdown, links(all), images);
  if (blocks.length === 0) throw new ToolError(`"markdown" has no content.`);
  return blocks;
}

/** Writes blocks into a new, empty page doc. */
export async function fillNewPage(pageId: string, blocks: HeadlessBlock[]): Promise<void> {
  // A new doc has nothing to sync; filling it needs only local state.
  const { doc, ready, release } = acquireDoc(docName.page(pageId));
  try {
    await ready;
    const written = doc.transact(() => writePageContent(doc, blocks, new Map()), MCP_ORIGIN);
    if (!written) throw new ToolError(`The page ${pageId} was created, but its Markdown could not be written. Add it with insert_content.`);
  } finally {
    release();
  }
}

/**
 * What get_page returns about the content: as Markdown with the checklist items, or as blocks,
 * which hold the same text and ids (a checklist item's id is its block's).
 */
export async function readContent(all: PageMeta[], page: PageMeta, includeBlocks: boolean) {
  if (page.folder) return { markdown: "", checklist: [] };
  return withDoc(docName.page(page.id), "read", (doc) => {
    if (page.whiteboard) {
      const texts = readElements(doc).filter((el) => el.text.trim());
      const images = whiteboardImages(doc);
      return { texts: texts.map((el) => ({ type: el.type, text: el.text })), ...(images.length ? { images } : {}) };
    }
    const fragment = doc.getXmlFragment("content");
    const ctx = serializer(all);
    return {
      version: contentVersion(fragment),
      ...(includeBlocks ? { blocks: readBlocks(fragment, ctx) } : { markdown: readMarkdown(fragment, ctx), checklist: readChecklist(fragment) }),
    };
  });
}

/** Runs one edit of a page's content, as one step to undo, and reports the page's new version. */
async function edit<T extends object>(args: Args, run: (fragment: Y.XmlFragment, all: PageMeta[]) => T) {
  const all = await pages();
  const page = requireContentPage(all, str(args, "pageId"));
  const name = docName.page(page.id);
  return withDoc(name, "write", (doc) => {
    const fragment = doc.getXmlFragment("content");
    requireVersion(fragment, optStr(args, "version"));
    const result = agentContentEdit(name, doc, () => run(fragment, all));
    return { pageId: page.id, ...result, version: contentVersion(fragment) };
  });
}

function place(args: Args): InsertPlace {
  const afterId = optStr(args, "afterId");
  const beforeId = optStr(args, "beforeId");
  if (afterId && beforeId) throw new ToolError(`Use either "afterId" or "beforeId", not both.`);
  return { afterId, beforeId, atStart: args.position === "start" };
}

// ---------------------------------------------------------------------------
// Edits of blocks: the single tools run one, edit_page runs several

type ContentEdit =
  | { action: "insert"; blocks: HeadlessBlock[]; place: InsertPlace }
  | { action: "replace"; ids: string[]; blocks: HeadlessBlock[] }
  | { action: "replace_text"; find: string; replace: string; all: boolean }
  | { action: "move"; ids: string[]; place: InsertPlace }
  | { action: "delete"; ids: string[] };
type Action = ContentEdit["action"];

/** What each action takes besides the optional fields. */
const FIELDS: Record<Action, { required: string[]; optional: string[] }> = {
  insert: { required: ["markdown"], optional: ["position", "afterId", "beforeId"] },
  replace: { required: ["blockIds", "markdown"], optional: [] },
  replace_text: { required: ["find", "replace"], optional: ["all"] },
  move: { required: ["blockIds"], optional: ["position", "afterId", "beforeId"] },
  delete: { required: ["blockIds"], optional: [] },
};

function parseEdit(action: Action, args: Args, all: PageMeta[], images: ReadonlySet<string>): ContentEdit {
  const ids = (args.blockIds as string[] | undefined) ?? [];
  if (FIELDS[action].required.includes("blockIds") && ids.length === 0) throw new ToolError(`"blockIds" needs at least one id.`);
  switch (action) {
    case "insert":
      return { action, blocks: parseMarkdown(str(args, "markdown"), all, images), place: place(args) };
    case "replace":
      return { action, ids, blocks: parseMarkdown(str(args, "markdown"), all, images) };
    case "replace_text":
      return { action, find: args.find as string, replace: args.replace as string, all: optBool(args, "all") ?? false };
    case "move":
      if (!args.afterId && !args.beforeId && !args.position) throw new ToolError(`Give "afterId", "beforeId" or "position".`);
      return { action, ids, place: place(args) };
    case "delete":
      return { action, ids };
  }
}

/** Applies an edit. Returns the ids of the blocks it wrote or moved, or how many passages it replaced. */
function applyEdit(fragment: Y.XmlFragment, edit: ContentEdit): string[] | number {
  switch (edit.action) {
    case "insert":
      return insertBlocks(fragment, edit.blocks, edit.place);
    case "replace":
      return replaceBlocks(fragment, edit.ids, edit.blocks);
    case "replace_text":
      return replaceText(fragment, edit.find, edit.replace, edit.all);
    case "move":
      return moveBlocks(fragment, edit.ids, edit.place);
    case "delete":
      deleteBlocks(fragment, edit.ids);
      return [];
  }
}

/** Entries of the blocks with these ids. */
function pick(entries: BlockEntry[], ids: readonly string[]): BlockEntry[] {
  const wanted = new Set(ids);
  return entries.filter((block) => wanted.has(block.id));
}

/** Entries of the blocks with these ids and of everything nested in them. */
function pickNested(entries: BlockEntry[], ids: readonly string[]): BlockEntry[] {
  const wanted = new Set(ids);
  let inside: number | null = null;
  return entries.filter((block) => {
    if (inside !== null && block.depth > inside) return true;
    inside = wanted.has(block.id) ? block.depth : null;
    return inside !== null;
  });
}

/** Applies edits in order and tells what each one did. */
function applyEdits(fragment: Y.XmlFragment, all: PageMeta[], edits: readonly ContentEdit[]): object[] {
  const needs = (...actions: Action[]) => edits.some((edit) => actions.includes(edit.action));
  const before = needs("replace", "delete") ? readBlocks(fragment, serializer(all)) : [];
  const results = edits.map((edit) => applyEdit(fragment, edit));
  const after = needs("insert", "replace", "delete") ? readBlocks(fragment, serializer(all)) : [];
  const left = new Set(after.map((block) => block.id));
  return edits.map((edit, index) => {
    const result = results[index]!;
    if (typeof result === "number") return { replaced: result };
    switch (edit.action) {
      case "insert":
        return { added: pick(after, result) };
      case "replace":
        return { blocks: pick(after, result), previous: pick(before, edit.ids) };
      case "delete":
        return { deleted: pickNested(before, edit.ids).filter((block) => !left.has(block.id)) };
      default:
        return { moved: result };
    }
  });
}

/** Runs one edit as a tool of its own. */
const editOnce = (action: Action) => (args: Args) =>
  edit(args, (fragment, all) => applyEdits(fragment, all, [parseEdit(action, args, all, storedImages(fragment))])[0]!);

/** Checks the edits of edit_page one after the other on a copy, so a bad one is found before the page changes. */
function parseEdits(fragment: Y.XmlFragment, all: PageMeta[], list: readonly Args[], allowRemoval: boolean): ContentEdit[] {
  if (list.length === 0) throw new ToolError(`"edits" needs at least one edit.`);
  if (list.length > MAX_EDITS) throw new ToolError(`"edits" takes at most ${MAX_EDITS} edits.`);
  const images = storedImages(fragment);
  const copy = new Y.Doc();
  try {
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(fragment.doc!));
    const target = copy.getXmlFragment("content");
    return list.map((args, index) => {
      const action = args.action as Action;
      try {
        const { required, optional } = FIELDS[action];
        const takes = `It takes: ${[...required.map((name) => `${name} (required)`), ...optional].join(", ")}.`;
        const missing = required.filter((name) => args[name] === undefined);
        if (missing.length) throw new ToolError(`${missing.map((name) => `"${name}"`).join(", ")} missing. ${takes}`);
        const extra = Object.keys(args).filter((name) => name !== "action" && !required.includes(name) && !optional.includes(name));
        if (extra.length) throw new ToolError(`${extra.map((name) => `"${name}"`).join(", ")} does not belong to this action. ${takes}`);
        if (action === "delete" && !allowRemoval) throw new ToolError(REMOVAL_OFF);
        const parsed = parseEdit(action, args, all, images);
        copy.transact(() => applyEdit(target, parsed));
        return parsed;
      } catch (error) {
        if (!(error instanceof ToolError)) throw error;
        throw new ToolError(`Edit ${index + 1} (${action}): ${error.message} Nothing on the page was changed.`);
      }
    });
  } finally {
    copy.destroy();
  }
}

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
};

/** Reads an image file on this computer and stores it where the open teamspace keeps images. */
async function storeImage(path: string): Promise<{ url: string; name: string }> {
  const name = path.split(/[\\/]/).pop() ?? "image";
  const type = IMAGE_TYPES[name.split(".").pop()?.toLowerCase() ?? ""];
  if (!type) throw new ToolError(`"${name}" is not a supported image. Use PNG, JPEG, GIF, WebP, AVIF or BMP.`);
  const target = syncTarget();
  if (!target && !isLocalWorkspace()) throw new ToolError("Images need a signed-in teamspace. Ask the user to sign in to Revia.");
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    // Tauri's postMessage fallback answers with a plain number array, which File would store as text.
    bytes = new Uint8Array(await invoke<ArrayBuffer>("mcp_read_image", { path }));
  } catch (error) {
    throw new ToolError(String(error));
  }
  const file = new File([bytes], name, { type });
  try {
    return target ? await saveTeamImage(target, file) : { url: await saveLocalImage(file), name };
  } catch (error) {
    throw new ToolError(`Could not store the image: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function contentTools(allowRemoval: boolean): Tool[] {
  return [
    {
      name: "insert_content",
      description:
        "Adds Markdown to an existing page or row: at the end (default), at the start, or next to a block. " +
        'Headings, lists, "- [ ] item" checklists, tables, code and quotes work; "@login" mentions a person and a link to a page\'s url mentions the page.',
      inputSchema: schema(
        {
          pageId: PAGE_ID,
          markdown: { type: "string" },
          ...PLACE,
          version: VERSION,
        },
        ["pageId", "markdown"],
      ),
      annotations: { title: "Add content", ...ADD },
      run: editOnce("insert"),
    },
    {
      name: "replace_text",
      description:
        "Finds a passage in a page's text and replaces it, keeping the formatting: the simplest way to fix or reword something. " +
        "The passage must be inside one block and appear once, unless all is true. An empty replacement removes it.",
      inputSchema: schema(
        {
          pageId: PAGE_ID,
          find: { type: "string", description: "The text as it is on the page, without Markdown marks." },
          replace: { type: "string", description: "Plain text to put there." },
          all: { type: "boolean", description: "Replace every occurrence. Default false." },
          version: VERSION,
        },
        ["pageId", "find", "replace"],
      ),
      annotations: { title: "Replace text", ...SET, idempotentHint: false },
      run: editOnce("replace_text"),
    },
    {
      name: "replace_blocks",
      description:
        "Replaces one or more blocks of a page with Markdown, for example to rewrite a paragraph or a whole section. " +
        "Block ids come from get_page with includeBlocks. Blocks you do not list stay as they are. The result has the old blocks as previous.",
      inputSchema: schema(
        { pageId: PAGE_ID, blockIds: BLOCK_IDS, markdown: { type: "string" }, version: VERSION },
        ["pageId", "blockIds", "markdown"],
      ),
      annotations: { title: "Replace blocks", ...SET, destructiveHint: true, idempotentHint: false },
      run: editOnce("replace"),
    },
    {
      name: "move_blocks",
      description:
        "Moves blocks within a page, with everything nested in them, next to another block or to the start or end. " +
        "They keep their order, ids and settings (an image keeps its width), so use this instead of deleting and adding again. Ids come from get_page with includeBlocks.",
      inputSchema: schema({ pageId: PAGE_ID, blockIds: BLOCK_IDS, ...PLACE, version: VERSION }, ["pageId", "blockIds"]),
      annotations: { title: "Move blocks", ...SET },
      run: editOnce("move"),
    },
    {
      name: "edit_page",
      description:
        "Makes several edits of one page at once: all of them or, when one is not possible, none. Best for reworking a page. " +
        "They run in order, each on the result of the one before, and use the block ids get_page gave. Each edit has an action and its fields: " +
        "insert (markdown; afterId, beforeId or position), replace (blockIds, markdown), replace_text (find, replace; all), " +
        "move (blockIds; afterId, beforeId or position)" + (allowRemoval ? ", delete (blockIds)" : "") + ". They work like the tools of their own. undo_edit takes back all of them together.",
      inputSchema: schema(
        {
          pageId: PAGE_ID,
          edits: {
            type: "array",
            items: schema(
              {
                action: { type: "string", enum: Object.keys(FIELDS) },
                markdown: { type: "string" },
                blockIds: BLOCK_IDS,
                ...PLACE,
                find: { type: "string" },
                replace: { type: "string" },
                all: { type: "boolean" },
              },
              ["action"],
            ),
          },
          version: VERSION,
        },
        ["pageId", "edits"],
      ),
      annotations: { title: "Edit page", ...SET, destructiveHint: true, idempotentHint: false },
      run: (args) =>
        edit(args, (fragment, all) => ({ results: applyEdits(fragment, all, parseEdits(fragment, all, args.edits as Args[], allowRemoval)) })),
    },
    {
      name: "undo_edit",
      description:
        "Takes back the last edit an agent made to a page's text with these tools; call it again for the one before. What the user changed since stays. " +
        "Only works for the pages edited most recently, until Revia closes. Titles, properties and new pages are not covered.",
      inputSchema: schema({ pageId: PAGE_ID }, ["pageId"]),
      annotations: { title: "Undo edit", ...SET, destructiveHint: true, idempotentHint: false },
      run: async (args) => {
        const page = requireContentPage(await pages(), str(args, "pageId"));
        return withDoc(docName.page(page.id), "write", (doc) => {
          const undone = undoAgentEdit(doc);
          if (!undone) throw new ToolError("There is no agent edit of this page left to undo.");
          return {
            pageId: page.id,
            undone: true,
            editsLeft: undone.left,
            ...(undone.kept ? { note: "Some blocks the edit had added were kept, because the page was changed inside them since." } : {}),
            version: contentVersion(doc.getXmlFragment("content")),
          };
        });
      },
    },
    {
      name: "add_image",
      description: "Puts an image file from this computer (PNG, JPEG, GIF, WebP, AVIF or BMP, up to 10 MB) on a page or row: at the end, or next to a block.",
      inputSchema: schema(
        {
          pageId: PAGE_ID,
          path: { type: "string", description: "Full path of the image file." },
          caption: { type: "string" },
          afterId: { type: "string", description: "Insert after this block." },
          beforeId: { type: "string", description: "Insert before this block." },
        },
        ["pageId", "path"],
      ),
      annotations: { title: "Add image", ...ADD },
      run: async (args) => {
        requireContentPage(await pages(), str(args, "pageId"));
        const at = place(args);
        const target = syncTarget();
        const image = await storeImage(str(args, "path"));
        return edit(args, (fragment, all) => {
          // The bytes went to the teamspace that was open then.
          if (syncTarget() !== target) throw new ToolError("The open teamspace changed during the call, so the image was not added. Try again.");
          const block = { type: "image", props: { ...image, caption: optStr(args, "caption") ?? "" } } as unknown as HeadlessBlock;
          return applyEdits(fragment, all, [{ action: "insert", blocks: [block], place: at }])[0]!;
        });
      },
    },
    {
      name: "add_checklist_items",
      description: "Adds unchecked checklist items to a page: at the end, or after the block with id afterId. Returns the new items with their ids.",
      inputSchema: schema(
        { pageId: PAGE_ID, items: { type: "array", items: { type: "string" } }, afterId: { type: "string" } },
        ["pageId", "items"],
      ),
      annotations: { title: "Add checklist items", ...ADD },
      run: (args) =>
        edit(args, (fragment) => {
          const items = (args.items as string[]).filter((item) => item.trim());
          if (items.length === 0) throw new ToolError(`"items" needs at least one non-empty string.`);
          return { added: addChecklistItems(fragment, items, optStr(args, "afterId"), MCP_ORIGIN) };
        }),
    },
    {
      name: "set_checklist_item",
      description:
        "Checks or unchecks checklist items, or changes the text of one. Give itemId for one item or itemIds for several. Ids come from get_page.",
      inputSchema: schema(
        {
          pageId: PAGE_ID,
          itemId: { type: "string" },
          itemIds: { type: "array", items: { type: "string" }, description: "Several items to check or uncheck at once." },
          checked: { type: "boolean" },
          text: { type: "string", description: "New plain text of the item. Only with one item." },
        },
        ["pageId"],
      ),
      annotations: { title: "Update checklist item", ...SET },
      run: async (args) => {
        const one = optStr(args, "itemId");
        const ids = [...new Set([...(one ? [one] : []), ...((args.itemIds as string[] | undefined) ?? [])])];
        const checked = optBool(args, "checked");
        const text = args.text === undefined ? null : str(args, "text");
        if (ids.length === 0) throw new ToolError(`Give "itemId" or "itemIds".`);
        if (checked === null && text === null) throw new ToolError(`Give "checked", "text" or both.`);
        if (text !== null && ids.length > 1) throw new ToolError(`"text" changes one item at a time.`);
        return edit(args, (fragment) => {
          const known = new Set(readChecklist(fragment).map((item) => item.id));
          const missing = ids.filter((id) => !known.has(id));
          if (missing.length) throw new ToolError(`No checklist item with id ${missing.join(", ")} on this page, so nothing was changed. Read the page again for current ids.`);
          const items = ids.map((id) => setChecklistItem(fragment, id, checked, MCP_ORIGIN, text));
          return one && ids.length === 1 ? items[0]! : { items };
        });
      },
    },
  ];
}

export function contentRemovalTools(): Tool[] {
  return [
    {
      name: "delete_blocks",
      description:
        "Deletes blocks of a page, with everything nested in them. The Trash does not hold them; undo_edit brings them back, and the result has the deleted Markdown. " +
        "Block ids come from get_page with includeBlocks.",
      inputSchema: schema({ pageId: PAGE_ID, blockIds: BLOCK_IDS, version: VERSION }, ["pageId", "blockIds"]),
      annotations: { title: "Delete blocks", ...REMOVE },
      run: editOnce("delete"),
    },
    {
      name: "delete_checklist_item",
      description: "Removes a checklist item (and anything nested under it) from a page. Item ids come from get_page.",
      inputSchema: schema({ pageId: PAGE_ID, itemId: { type: "string" } }, ["pageId", "itemId"]),
      annotations: { title: "Delete checklist item", ...REMOVE },
      run: (args) => edit(args, (fragment) => ({ removed: deleteChecklistItem(fragment, str(args, "itemId"), MCP_ORIGIN) })),
    },
  ];
}
