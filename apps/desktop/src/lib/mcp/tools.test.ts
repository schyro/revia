// @vitest-environment jsdom
import { beforeAll, describe, expect, test, vi } from "vitest";
import { isLocalWorkspace, openWorkspace } from "../workspace";
import { handleMessage } from "./protocol";
import { mcpTools } from "./tools";
import { readLocalImage } from "../local-images";

vi.mock("../../router", () => ({ router: { navigate: vi.fn() } }));
// Stands in for the file on disk and for IndexedDB, which jsdom lacks.
const PNG = [137, 80, 78, 71, 255];
const LOCAL_IMAGE = "revia-local-image:00000000-0000-4000-8000-000000000001";
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<object>()), invoke: vi.fn(async () => PNG) }));
vi.mock("../local-images", async (original) => {
  let stored: Blob | undefined;
  return {
    ...(await original<object>()),
    saveLocalImage: async (file: Blob) => ((stored = file), LOCAL_IMAGE),
    readLocalImage: vi.fn(async () => stored),
  };
});

/** Calls a tool the way an agent does, over the protocol, in the in-memory local workspace. */
async function raw(name: string, args: object, tools = mcpTools({ allowWrites: true, allowRemoval: true })) {
  const message = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } };
  const { result } = JSON.parse(await handleMessage(JSON.stringify(message), tools, { name: "revia", version: "0" }));
  return { failed: result.isError as boolean, text: result.content[0].text as string, image: result.content[1] };
}
async function call(name: string, args: object = {}) {
  const { failed, text } = await raw(name, args);
  if (failed) throw new Error(text);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return JSON.parse(text) as any;
}

beforeAll(() => {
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
    expect(read.markdown).toBe("# Goals\n\nShip it today.\n\n- [ ] one\n\nThe end.\n");
    const heading = read.blocks[0].id;
    await call("replace_blocks", { pageId: id, blockIds: heading, markdown: "## Aims", version: read.version });
    expect(await raw("delete_blocks", { pageId: id, blockIds: [heading], version: read.version })).toMatchObject({ failed: true });
    const item = await call("set_checklist_item", { pageId: id, itemId: read.checklist[0].id, checked: true, text: "first" });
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

  test("trash and restore", async () => {
    const page = await call("create_page", { title: "Old" });
    await call("move_to_trash", { pageId: page.id });
    expect((await call("list_pages", { inTrash: true })).trash).toMatchObject([{ id: page.id }]);
    expect(await call("restore_page", { pageId: page.id })).toMatchObject({ inTrash: false });
  });
});
