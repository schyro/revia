/** MCP tools that read and edit page content. */
import { invoke } from "@tauri-apps/api/core";
import { docName, readElements, type PageMeta } from "@revia/core";
import type * as Y from "yjs";
import { acquireDoc, syncTarget } from "../docs";
import { saveLocalImage } from "../local-images";
import { parsePageLink } from "../page-link";
import { activeTeamspace } from "../session";
import { saveTeamImage } from "../team-images";
import { writePageContent } from "../transfer/import";
import type { HeadlessBlock } from "../transfer/headless";
import { isLocalWorkspace } from "../workspace";
import { ToolError } from "./args";
import { addChecklistItems, deleteChecklistItem, readChecklist, setChecklistItem } from "./checklist";
import {
  agentContext,
  contentVersion,
  deleteBlocks,
  insertBlocks,
  markdownBlocks,
  readBlocks,
  readMarkdown,
  replaceBlocks,
  replaceText,
  requireVersion,
  storedImages,
  type MarkdownLinks,
} from "./content";
import { ADD, MCP_ORIGIN, optBool, optStr, pages, people, REMOVE, requireContentPage, schema, SET, str, urlOf, withDoc, type Args } from "./context";
import { whiteboardImages } from "./images";
import type { Tool } from "./protocol";

const MAX_MARKDOWN = 200_000;

const VERSION = {
  type: "string",
  description: "Optional: the version get_page returned. The edit is refused if the page changed since.",
} as const;
const PAGE_ID = { type: "string", description: "Id of a page or database row." } as const;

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

/** What get_page returns about the content. */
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
      markdown: readMarkdown(fragment, ctx),
      checklist: readChecklist(fragment),
      ...(includeBlocks ? { blocks: readBlocks(fragment, ctx) } : {}),
    };
  });
}

/** Runs one edit of a page's content and reports the page's new version. */
async function edit<T extends object>(args: Args, run: (fragment: Y.XmlFragment, all: PageMeta[]) => T) {
  const all = await pages();
  const page = requireContentPage(all, str(args, "pageId"));
  return withDoc(docName.page(page.id), "write", (doc) => {
    const fragment = doc.getXmlFragment("content");
    requireVersion(fragment, optStr(args, "version"));
    const result = doc.transact(() => run(fragment, all), MCP_ORIGIN);
    return { pageId: page.id, ...result, version: contentVersion(fragment) };
  });
}

function place(args: Args) {
  const afterId = optStr(args, "afterId");
  const beforeId = optStr(args, "beforeId");
  if (afterId && beforeId) throw new ToolError(`Use either "afterId" or "beforeId", not both.`);
  return { afterId, beforeId };
}

function added(fragment: Y.XmlFragment, all: PageMeta[], ids: string[]) {
  const wanted = new Set(ids);
  return readBlocks(fragment, serializer(all)).filter((block) => wanted.has(block.id));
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

export function contentTools(): Tool[] {
  return [
    {
      name: "insert_content",
      description:
        "Adds Markdown to an existing page or row: at the end, at the start, or next to a block. " +
        'Headings, lists, "- [ ] item" checklists, tables, code and quotes work; "@login" mentions a person and a link to a page\'s url mentions the page.',
      inputSchema: schema(
        {
          pageId: PAGE_ID,
          markdown: { type: "string" },
          position: { type: "string", enum: ["end", "start"], description: "Default end. Ignored with afterId or beforeId." },
          afterId: { type: "string", description: "Insert after this block (ids: get_page with includeBlocks)." },
          beforeId: { type: "string", description: "Insert before this block." },
          version: VERSION,
        },
        ["pageId", "markdown"],
      ),
      annotations: { title: "Add content", ...ADD },
      run: (args) =>
        edit(args, (fragment, all) => {
          const blocks = parseMarkdown(str(args, "markdown"), all, storedImages(fragment));
          const ids = insertBlocks(fragment, blocks, { ...place(args), atStart: args.position === "start" });
          return { added: added(fragment, all, ids) };
        }),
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
      run: (args) =>
        edit(args, (fragment) => ({
          replaced: replaceText(fragment, args.find as string, args.replace as string, optBool(args, "all") ?? false),
        })),
    },
    {
      name: "replace_blocks",
      description:
        "Replaces one or more blocks of a page with Markdown, for example to rewrite a paragraph or a whole section. " +
        "Block ids come from get_page with includeBlocks. Blocks you do not list stay as they are.",
      inputSchema: schema(
        { pageId: PAGE_ID, blockIds: { type: "array", items: { type: "string" } }, markdown: { type: "string" }, version: VERSION },
        ["pageId", "blockIds", "markdown"],
      ),
      annotations: { title: "Replace blocks", ...SET, destructiveHint: true, idempotentHint: false },
      run: (args) =>
        edit(args, (fragment, all) => {
          const ids = args.blockIds as string[];
          if (ids.length === 0) throw new ToolError(`"blockIds" needs at least one id.`);
          const blocks = parseMarkdown(str(args, "markdown"), all, storedImages(fragment));
          return { blocks: added(fragment, all, replaceBlocks(fragment, ids, blocks)) };
        }),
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
          return { added: added(fragment, all, insertBlocks(fragment, [block], at)) };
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
        "Deletes blocks of a page, with everything nested in them. This cannot be restored from the Trash; the result has the deleted Markdown. " +
        "Block ids come from get_page with includeBlocks.",
      inputSchema: schema({ pageId: PAGE_ID, blockIds: { type: "array", items: { type: "string" } }, version: VERSION }, ["pageId", "blockIds"]),
      annotations: { title: "Delete blocks", ...REMOVE },
      run: (args) =>
        edit(args, (fragment, all) => {
          const ids = args.blockIds as string[];
          if (ids.length === 0) throw new ToolError(`"blockIds" needs at least one id.`);
          const before = readBlocks(fragment, serializer(all));
          deleteBlocks(fragment, ids);
          const left = new Set(readBlocks(fragment, serializer(all)).map((block) => block.id));
          return { deleted: before.filter((block) => !left.has(block.id)) };
        }),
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
