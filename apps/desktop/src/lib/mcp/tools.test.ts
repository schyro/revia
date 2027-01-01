// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { isLocalWorkspace, openWorkspace } from "../workspace";
import { docName } from "@revia/core";
import * as Y from "yjs";
import { dismissAgentEdit, undoAgentEdit, useAgentEdited } from "./agent-history";
import { insertBlocks, markdownBlocks, replaceText } from "./content";
import { handleMessage } from "./protocol";
import { mcpTools } from "./tools";
import { readLocalImage, saveLocalImage } from "../local-images";
import { acquireDoc } from "../docs";

vi.mock("../../router", () => ({ router: { navigate: vi.fn() } }));
// Stands in for the file on disk and for IndexedDB, which jsdom lacks.
const PNG = [137, 80, 78, 71, 255];
const LOCAL_IMAGE = "revia-local-image:00000000-0000-4000-8000-000000000001";
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<object>()), invoke: vi.fn(async () => PNG) }));
vi.mock("../local-images", async (original) => {
  let stored: Blob | undefined;
  return {
    ...(await original<object>()),
    saveLocalImage: vi.fn(async (file: Blob) => ((stored = file), LOCAL_IMAGE)),
    readLocalImage: vi.fn(async () => stored),
  };
});

/** Calls a tool the way an agent does, over the protocol, in the in-memory local workspace. */
async function raw(name: string, args: object, tools = mcpTools({ allowWrites: true, allowRemoval: true })) {
  const message = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } };
  const { result } = JSON.parse(await handleMessage(JSON.stringify(message), tools, { name: "revia", version: "0" }));
  return { failed: result.isError as boolean, text: result.content[0].text as string, image: result.content[1], images: result.content.slice(1) };
}
async function call(name: string, args: object = {}) {
  const { failed, text } = await raw(name, args);
  if (failed) throw new Error(text);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return JSON.parse(text) as any;
}

beforeAll(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  openWorkspace(null, null);
  expect(isLocalWorkspace()).toBe(true);
});

const board = () => call("create_database", { title: "Tasks" });
const titles = (result: { rows: { title: string }[] }) => result.rows.map((row) => row.title);

describe("MCP tools", () => {
  test("lists every tool with a schema, and fewer without access", async () => {
    const names = (allowWrites: boolean, allowRemoval: boolean) =>
      mcpTools({ allowWrites, allowRemoval }).filter((t) => !t.disabled).map((t) => t.name);
    const all = names(true, true);
    expect(new Set(all).size).toBe(all.length);
    expect(names(true, false)).not.toContain("delete_blocks");
    expect(names(false, true)).not.toContain("create_row");
    expect(names(false, true)).not.toContain("move_to_trash");
    const refused = await raw("create_page", { title: "x" }, mcpTools({ allowWrites: false, allowRemoval: false }));
    expect(refused).toMatchObject({ failed: true, text: expect.stringMatching(/Allow changes/) });
  });

  test("creates, edits and reads a page", async () => {
    const { id } = await call("create_page", { title: "Notes", markdown: "# Goals\n\nShip it soon.\n\n- [ ] one" });
    await call("replace_text", { pageId: id, find: "soon", replace: "today" });
    await call("insert_content", { pageId: id, markdown: "The end." });
    const read = await call("get_page", { pageId: id, includeBlocks: true });
    // Blocks replace the Markdown and the checklist, which would only repeat them.
    expect(read).not.toHaveProperty("markdown");
    expect(read).not.toHaveProperty("checklist");
    expect(read.blocks.map((b: { markdown: string }) => b.markdown)).toEqual(["# Goals", "Ship it today.", "- [ ] one", "The end."]);
    const item1 = read.blocks[2].id;
    expect((await call("get_page", { pageId: id })).checklist[0].id).toBe(item1);
    const heading = read.blocks[0].id;
    const replaced = await call("replace_blocks", { pageId: id, blockIds: heading, markdown: "## Aims", version: read.version });
    expect(replaced).toMatchObject({ blocks: [{ id: heading, markdown: "## Aims" }], previous: [{ id: heading, markdown: "# Goals" }] });
    expect(await raw("delete_blocks", { pageId: id, blockIds: [heading], version: read.version })).toMatchObject({ failed: true });
    const item = await call("set_checklist_item", { pageId: id, itemId: item1, checked: true, text: "first" });
    expect(item).toMatchObject({ text: "first", checked: true });
    expect((await call("get_page", { pageId: id })).markdown).toContain("## Aims\n\nShip it today.\n\n- [x] first");
    expect(await call("update_page", { pageId: id, title: "Plan" })).toMatchObject({ title: "Plan" });
  });

  test("creates rows together, with new tags but no new status", async () => {
    const db = await board();
    const made = await call("create_rows", {
      databaseId: db.id,
      rows: [
        { title: "A", values: { Tags: ["License"], Due: "2026-01-10" }, markdown: "Details" },
        { title: "B", values: { Tags: ["license", "UI"], Due: "2026-01-20" } },
      ],
    });
    expect(made.createdOptions).toEqual({ Tags: ["License", "UI"] });
    expect(made.rows[1].values.Tags).toEqual(["License", "UI"]);
    expect((await call("get_page", { pageId: made.rows[0].id })).markdown).toBe("Details\n");

    const bad = await raw("create_rows", {
      databaseId: db.id,
      rows: [{ title: "C", values: { Tags: ["Never"] } }, { title: "D", values: { Status: "Nearly" } }],
    });
    expect(bad).toMatchObject({ failed: true, text: expect.stringMatching(/Row 2: .*Options: "To do".*No rows were created/) });
    const after = await call("get_database", { databaseId: db.id });
    expect(after.rowCount).toBe(2);
    expect(after.properties.find((p: { name: string }) => p.name === "Tags").options).toHaveLength(2);
  });

  test("updates rows of several databases together or not at all", async () => {
    const [one, two] = [await board(), await board()];
    const a = await call("create_row", { databaseId: one.id, title: "A" });
    const b = await call("create_row", { databaseId: two.id, title: "B" });
    const failed = await raw("update_rows", {
      rows: [{ rowId: a.id, values: { Status: "Done" } }, { rowId: b.id, values: { Status: "Nope" } }],
    });
    expect(failed.text).toMatch(/Row 2: .*No rows were changed/);
    expect((await call("query_rows", { databaseId: one.id, done: true })).total).toBe(0);
    const done = await call("update_rows", { rows: [a, b].map((row) => ({ rowId: row.id, values: { Status: "Done" } })) });
    expect(done.rows.map((row: { done: boolean }) => row.done)).toEqual([true, true]);
  });

  test("queries by range, sort, view and page, and reorders rows", async () => {
    const db = await board();
    const { rows } = await call("create_rows", {
      databaseId: db.id,
      rows: [1, 2, 3].map((n) => ({ title: `T${n}`, values: { Due: `2026-01-0${n}` } })),
    });
    const query = (args: object) => call("query_rows", { databaseId: db.id, ...args });
    const range = [
      { property: "Due", op: "onOrAfter", value: "2026-01-02" },
      { property: "Due", op: "before", value: "2026-02-01" },
    ];
    expect(titles(await query({ filters: range, sorts: [{ property: "Due", direction: "desc" }] }))).toEqual(["T3", "T2"]);
    const first = await query({ limit: 2, properties: ["Due"] });
    expect(first).toMatchObject({ total: 3, nextOffset: 2 });
    expect(first.rows[0].values).toEqual({ Due: "2026-01-01" });
    expect(titles(await query({ offset: first.nextOffset }))).toEqual(["T3"]);

    const view = await call("create_view", { databaseId: db.id, name: "Late", type: "table", filters: [range[0]] });
    expect(view.filters).toEqual([range[0]]);
    expect(titles(await query({ view: "late" }))).toEqual(["T2", "T3"]);
    await call("update_view", { databaseId: db.id, view: "Late", filters: [{ property: "Status", op: "isEmpty" }], name: "Open" });
    expect((await query({ view: "Open" })).total).toBe(3);
    expect((await raw("query_rows", { databaseId: db.id, filters: [{ property: "Due", op: "like", value: "x" }] })).text).toMatch(/Ops: is, before/);

    await call("move_page", { pageId: rows[2].id, position: "start" });
    await call("move_page", { pageId: rows[0].id, afterId: rows[1].id });
    await call("create_row", { databaseId: db.id, title: "T1.5", afterId: rows[2].id });
    expect(titles(await query({}))).toEqual(["T3", "T1.5", "T2", "T1"]);
  });

  test("builds a database with its own properties and changes them", async () => {
    const db = await call("create_database", {
      title: "Bugs",
      properties: [{ name: "State", type: "status" }, { name: "Severity", type: "select", options: ["Low", { name: "High", color: "red" }] }],
    });
    expect(db.views.map((v: { type: string }) => v.type)).toEqual(["board", "table"]);
    await call("add_property", { databaseId: db.id, name: "Notes", type: "text" });
    const changed = await call("update_property", {
      databaseId: db.id,
      property: "severity",
      name: "Impact",
      options: [{ name: "low", newName: "Minor" }, { name: "Critical" }],
    });
    expect(changed).toEqual({ name: "Impact", type: "select", options: [{ name: "Minor" }, { name: "High" }, { name: "Critical" }] });
    expect((await raw("add_property", { databaseId: db.id, name: "notes", type: "url" })).text).toMatch(/already a property/);
  });

  test("moves pages between folders but not into themselves", async () => {
    const folder = await call("create_page", { title: "Folder", folder: true });
    const page = await call("create_page", { title: "Page" });
    expect(await call("move_page", { pageId: page.id, parentId: folder.id })).toMatchObject({ path: "Folder" });
    expect((await raw("move_page", { pageId: folder.id, parentId: page.id })).text).toMatch(/into itself/);
    expect(await call("move_page", { pageId: page.id, parentId: null })).toMatchObject({ parentId: null });
    expect((await raw("insert_content", { pageId: folder.id, markdown: "x" })).text).toMatch(/is a folder/);
  });

  test("lists pages in sidebar order, also after a move", async () => {
    const folder = await call("create_page", { title: "Ordered", folder: true });
    const [a, b, c] = [
      await call("create_page", { title: "A", parentId: folder.id }),
      await call("create_page", { title: "B", parentId: folder.id }),
      await call("create_page", { title: "C", parentId: folder.id }),
    ];
    const inner = await call("create_page", { title: "Inner", parentId: a.id });
    await call("move_page", { pageId: c.id, beforeId: a.id });
    const ids = (list: { id: string }[]) => list.map((page) => page.id);
    expect(ids((await call("list_pages", { parentId: folder.id })).pages)).toEqual([c.id, a.id, b.id]);
    expect(ids((await call("get_page", { pageId: folder.id })).children)).toEqual([c.id, a.id, b.id]);
    const all = ids((await call("list_pages")).pages);
    const at = all.indexOf(folder.id);
    expect(all.slice(at, at + 5)).toEqual([folder.id, c.id, a.id, inner.id, b.id]);
  });

  test("shows the images on a page, and only those", async () => {
    const page = await call("create_page", { title: "Bug" });
    await call("add_image", { pageId: page.id, path: "C:\\shots\\bug.png" });
    expect((await call("get_page", { pageId: page.id })).markdown).toContain(LOCAL_IMAGE);
    const shown = await raw("get_image", { pageId: page.id, image: LOCAL_IMAGE });
    expect(shown).toMatchObject({ failed: false, image: { type: "image", mimeType: "image/png", data: btoa(String.fromCharCode(...PNG)) } });

    const other = await call("create_page", { title: "Other" });
    expect(await raw("get_image", { pageId: other.id, image: LOCAL_IMAGE })).toMatchObject({ failed: true, text: expect.stringMatching(/not on this page/) });
    vi.mocked(readLocalImage).mockResolvedValueOnce(undefined);
    expect(await raw("get_image", { pageId: page.id, image: LOCAL_IMAGE })).toMatchObject({ failed: true, text: expect.stringMatching(/not on this device/) });
  });

  test("shows several images at once and says which ones it could not", async () => {
    const page = await call("create_page", { title: "Shots" });
    const many = ["10", "11", "12", "13", "14", "15"].map((n) => `revia-local-image:00000000-0000-4000-8000-0000000000${n}`);
    for (const url of many) {
      vi.mocked(saveLocalImage).mockResolvedValueOnce(url);
      await call("add_image", { pageId: page.id, path: "C:\\shots\\bug.png" });
    }
    const missing = "revia-local-image:00000000-0000-4000-8000-000000000099";
    const some = await raw("get_image", { pageId: page.id, image: many[0], images: [missing, many[1], many[0]] });
    expect(some).toMatchObject({ failed: false, images: [{ type: "image" }, { type: "image" }] });
    expect(JSON.parse(some.text)).toMatchObject({ images: [many[0], many[1]], notShown: [{ image: missing, reason: expect.stringMatching(/not on this page/) }] });

    const big = new Blob([new Uint8Array(1_900_000)], { type: "image/png" });
    for (const _ of many) vi.mocked(readLocalImage).mockResolvedValueOnce(big);
    const full = await raw("get_image", { pageId: page.id, images: many });
    expect(full.images).toHaveLength(4);
    expect(JSON.parse(full.text).notShown).toMatchObject([{ image: many[4], reason: expect.stringMatching(/another call/) }, { image: many[5] }]);
    expect((await raw("get_image", { pageId: page.id })).text).toMatch(/Give "image" or "images"/);
    expect((await raw("get_image", { pageId: page.id, images: [missing, missing.replace("99", "98")] })).failed).toBe(true);
  });

  const blocksOf = async (pageId: string) => (await call("get_page", { pageId, includeBlocks: true })).blocks as { id: string; markdown: string }[];
  const markdownOf = async (pageId: string) => (await call("get_page", { pageId })).markdown as string;

  test("edit_page makes all edits or none, and they undo together", async () => {
    const { id } = await call("create_page", { title: "Batch", markdown: "one\n\ntwo\n\nthree" });
    const [one, two, three] = (await blocksOf(id)).map((b) => b.id);
    const start = await call("get_page", { pageId: id });
    const good = [
      { action: "replace", blockIds: [one], markdown: "# One" },
      { action: "insert", afterId: one, markdown: "new" },
      { action: "move", blockIds: [three], position: "start" },
      { action: "replace_text", find: "new", replace: "newer" },
    ];
    const bad = async (edits: object[], message: RegExp, tools?: ReturnType<typeof mcpTools>) => {
      expect(await raw("edit_page", { pageId: id, edits }, tools)).toMatchObject({ failed: true, text: expect.stringMatching(message) });
      expect(await call("get_page", { pageId: id })).toMatchObject({ markdown: start.markdown, version: start.version });
    };
    await bad([...good, { action: "delete", blockIds: ["gone"] }], /^Edit 5 \(delete\): No block with id "gone".*Nothing on the page was changed/);
    await bad([{ action: "delete", blockIds: [two] }, { action: "insert", afterId: two, markdown: "x" }], /^Edit 2 \(insert\): No block/);
    await bad([{ action: "insert", markdown: "x", find: "y" }], /"find" does not belong to this action/);
    await bad([{ action: "replace", markdown: "x" }], /"blockIds" missing/);
    await bad([{ action: "move", blockIds: [one] }], /Give "afterId"/);
    await bad([...good, { action: "delete", blockIds: [two] }], /Edit 5 .*Allow archiving and Trash/, mcpTools({ allowWrites: true, allowRemoval: false }));
    expect((await raw("edit_page", { pageId: id, edits: good, version: "old" })).text).toMatch(/changed since you read it/);

    const done = await call("edit_page", { pageId: id, edits: [...good, { action: "delete", blockIds: [two] }], version: start.version });
    expect(done.results).toMatchObject([
      { blocks: [{ id: one, markdown: "# One" }], previous: [{ markdown: "one" }] },
      { added: [{ markdown: "newer" }] },
      { moved: [three] },
      { replaced: 1 },
      { deleted: [{ id: two, markdown: "two" }] },
    ]);
    expect(await markdownOf(id)).toBe("three\n\n# One\n\nnewer\n");
    expect(await call("undo_edit", { pageId: id })).toMatchObject({ undone: true, editsLeft: 0, version: start.version });
    expect(await markdownOf(id)).toBe(start.markdown);
    expect((await raw("undo_edit", { pageId: id })).text).toMatch(/no agent edit/);
  });

  test("undoes agent edits one by one and keeps what the user changed since", async () => {
    const { id } = await call("create_page", { title: "Mixed", markdown: "alpha\n\nbeta\n\n- [ ] task" });
    const { doc, release } = acquireDoc(docName.page(id));
    const fragment = doc.getXmlFragment("content");
    /** Types into the text that has `after`, as the user would. */
    const type = (after: string, text: string) => doc.transact(() => replaceText(fragment, after, after + text, false), "user");
    const [alpha, beta] = (await blocksOf(id)).map((b) => b.id);

    // A rewrite nobody touched disappears; typing elsewhere stays.
    await call("replace_blocks", { pageId: id, blockIds: [alpha], markdown: "ALPHA\n\nextra" });
    await call("replace_text", { pageId: id, find: "beta", replace: "gamma" });
    type("task", " mine");
    expect(await call("undo_edit", { pageId: id })).toMatchObject({ editsLeft: 1 });
    expect(await markdownOf(id)).toBe("ALPHA\n\nextra\n\nbeta\n\n- [ ] task mine\n");
    const second = await call("undo_edit", { pageId: id });
    expect(second).not.toHaveProperty("note");
    expect(await markdownOf(id)).toBe("alpha\n\nbeta\n\n- [ ] task mine\n");

    // A new block the user wrote in stays, next to the old one, each with its own id.
    await call("replace_blocks", { pageId: id, blockIds: [beta], markdown: "BETA\n\nplain" });
    type("BETA", " and me");
    expect(await call("undo_edit", { pageId: id })).toMatchObject({ note: expect.stringMatching(/kept/) });
    const after = await blocksOf(id);
    expect(after.map((b) => b.markdown).sort()).toEqual(["- [ ] task mine", "BETA and me", "alpha", "beta"]);
    expect(new Set(after.map((b) => b.id)).size).toBe(after.length);

    // Two groups of nested blocks in one block are joined.
    const parent = await call("insert_content", { pageId: id, markdown: "- parent\n  - old child" });
    type("parent", "!");
    const child = (await blocksOf(id)).find((b) => b.markdown === "- old child")!.id;
    await call("delete_blocks", { pageId: id, blockIds: [child] });
    doc.transact(() => {
      const holder = (fragment.get(0) as Y.XmlElement).toArray().find((n) => (n as Y.XmlElement).getAttribute("id") === parent.added[0].id) as Y.XmlElement;
      const scratch = new Y.Doc().getXmlFragment("content");
      insertBlocks(scratch, markdownBlocks("- user child", { pageOf: () => null, personOf: () => null }), {});
      holder.insert(holder.length, [(scratch.get(0) as Y.XmlElement).clone()]);
    }, "user");
    await call("undo_edit", { pageId: id });
    expect((await blocksOf(id)).map((b) => b.markdown)).toEqual(expect.arrayContaining(["- parent!", "- old child", "- user child"]));
    release();
  });

  test("the notice follows the last agent edit", async () => {
    const { id } = await call("create_page", { title: "Notice", markdown: "text" });
    const { doc, release } = acquireDoc(docName.page(id));
    const result = { current: false };
    const Probe = () => ((result.current = useAgentEdited(doc)), null);
    const root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Probe)));
    expect(result.current).toBe(false);
    await act(() => call("insert_content", { pageId: id, markdown: "more" }));
    expect(result.current).toBe(true);
    act(() => dismissAgentEdit(doc));
    expect(result.current).toBe(false);
    await act(() => call("replace_text", { pageId: id, find: "more", replace: "less" }));
    expect(result.current).toBe(true);
    await raw("replace_text", { pageId: id, find: "nowhere", replace: "x" });
    act(() => void undoAgentEdit(doc));
    act(() => void undoAgentEdit(doc));
    expect(result.current).toBe(false);
    expect(await markdownOf(id)).toBe("text\n");
    act(() => root.unmount());
    release();
  });

  test("keeps the steps of the five pages edited last", async () => {
    const made: string[] = [];
    for (let n = 0; n < 6; n += 1) {
      const { id } = await call("create_page", { title: `P${n}`, markdown: "text" });
      await call("insert_content", { pageId: id, markdown: "more" });
      made.push(id);
    }
    expect((await raw("undo_edit", { pageId: made[0] })).failed).toBe(true);
    for (const id of made.slice(1)) {
      await call("undo_edit", { pageId: id });
      expect(await markdownOf(id)).toBe("text\n");
    }
  });

  test("trash and restore", async () => {
    const page = await call("create_page", { title: "Old" });
    await call("move_to_trash", { pageId: page.id });
    expect((await call("list_pages", { inTrash: true })).trash).toMatchObject([{ id: page.id }]);
    expect(await call("restore_page", { pageId: page.id })).toMatchObject({ inTrash: false });
  });
});
