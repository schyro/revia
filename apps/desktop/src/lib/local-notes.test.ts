import { beforeEach, expect, test, vi } from "vitest";
import * as Y from "yjs";
import { addElements, createPage, docName, readElements, readPages } from "@revia/core";
import { moveLocalNotes } from "./local-notes";
import { requireImageSupport, saveTeamImage } from "./team-images";

const docs = new Map<string, Y.Doc>();
const space = { repoId: 77, fullName: "team/notes" };
vi.mock("./docs", () => ({
  acquireDoc: (name: string, options: { sync: boolean }) => {
    expect(options.sync).toBe(false);
    return { doc: docs.get(name)!, ready: Promise.resolve(), release: vi.fn() };
  },
}));
vi.mock("./workspace", () => ({ LOCAL_WORKSPACE: "local" }));
vi.mock("./local-images", () => ({ readLocalImage: async () => new Blob(["test"]) }));
vi.mock("./team-images", () => ({ assetTarget: (target: unknown) => target, saveTeamImage: vi.fn(), requireImageSupport: vi.fn() }));
vi.mock("./session", () => ({ MIN_WHITEBOARD_IMAGE_RELAY: "0.4.0" }));
vi.mock("./persistence/attach", () => ({ compactLocal: vi.fn() }));
vi.mock("./i18n", () => ({ translate: (key: string) => key }));

function fixture() {
  const local = new Y.Doc();
  const target = new Y.Doc();
  docs.set("local", local);
  const page = createPage(local, { kind: "page", parentId: null, title: "Test", createdBy: "local" });
  const doc = new Y.Doc();
  docs.set(docName.page(page), doc);
  const group = new Y.XmlElement("blockGroup");
  doc.getXmlFragment("content").push([group]);
  const images = ["a", "b", "a"].map((id) => {
    const node = new Y.XmlElement("image");
    group.push([node]);
    node.setAttribute("url", "revia-local-image:" + id);
    return node;
  });
  return { local, target, images, page };
}

beforeEach(() => {
  docs.clear();
  vi.resetAllMocks();
});

test("a failed second upload leaves all original images and the source tree intact", async () => {
  const { local, target, images } = fixture();
  vi.mocked(saveTeamImage).mockResolvedValueOnce({ url: "revia-asset:1", name: "test.webp" }).mockRejectedValueOnce(new Error("full"));
  await expect(moveLocalNotes(target, space)).rejects.toThrow("full");
  expect(readPages(target)).toHaveLength(0);
  expect(readPages(local)).toHaveLength(1);
  expect(images[0]!.getAttribute("url")).toBe("revia-local-image:a");
});

test("uploads to the chosen teamspace once per image and patches all nested blocks", async () => {
  const { local, target, images } = fixture();
  vi.mocked(saveTeamImage).mockResolvedValue({ url: "revia-asset:1", name: "test.webp" });
  await moveLocalNotes(target, space);
  expect(saveTeamImage).toHaveBeenCalledTimes(2);
  expect(saveTeamImage).toHaveBeenCalledWith(space, expect.any(Blob), false);
  expect(readPages(target)).toHaveLength(1);
  expect(readPages(local)).toHaveLength(0);
  for (const image of images) expect(image.getAttribute("url")).toBe("revia-asset:1");
});

function addBoard(local: Y.Doc, parentId: string) {
  const id = createPage(local, { kind: "page", parentId, title: "Board", whiteboard: true, createdBy: "local" });
  const doc = new Y.Doc();
  docs.set(docName.page(id), doc);
  addElements(doc, [
    { type: "image", x: 0, y: 0, src: "revia-local-image:a" },
    { type: "sticky", x: 10, y: 10, text: "Note" },
  ]);
  return { id, doc };
}

test("whiteboards move with their parent and their images are uploaded", async () => {
  const { local, target, page } = fixture();
  vi.mocked(saveTeamImage).mockResolvedValue({ url: "revia-asset:1", name: "test.webp" });
  const board = addBoard(local, page);
  await moveLocalNotes(target, space);
  expect(readPages(local)).toHaveLength(0);
  expect(readPages(target).find((p) => p.id === board.id)).toMatchObject({ parentId: page, whiteboard: true });
  expect(readElements(board.doc)).toMatchObject([{ src: "revia-asset:1" }, { text: "Note" }]);
  // "a" is also on the page: uploaded once.
  expect(saveTeamImage).toHaveBeenCalledTimes(2);
});

test("a relay that would delete whiteboard images leaves everything on this device", async () => {
  const { local, target, page } = fixture();
  vi.mocked(saveTeamImage).mockResolvedValue({ url: "revia-asset:1", name: "test.webp" });
  const board = addBoard(local, page);
  vi.mocked(requireImageSupport).mockImplementation(() => {
    throw new Error("old relay");
  });
  await expect(moveLocalNotes(target, space)).rejects.toThrow("old relay");
  expect(readPages(target)).toHaveLength(0);
  expect(readPages(local)).toHaveLength(2);
  expect(readElements(board.doc)[0]).toMatchObject({ src: "revia-local-image:a" });
});
