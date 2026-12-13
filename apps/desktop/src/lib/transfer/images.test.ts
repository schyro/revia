// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import * as Y from "yjs";
import { strFromU8, unzipSync } from "fflate";
import { blocksToYXmlFragment, yXmlFragmentToBlocks } from "@blocknote/core/yjs";
import { createPage, docName, MANIFEST_FILE, readPages } from "@revia/core";
import { headlessEditor, type HeadlessBlock } from "./headless";
import { buildExport, type ExportSource } from "./export";
import { planImport, runImport, type ImportTarget } from "./import";
import { safeUrl } from "./serialize";

const LOCAL_A = "revia-local-image:11111111-1111-1111-1111-111111111111";
const LOCAL_B = "revia-local-image:22222222-2222-2222-2222-222222222222";
const LOCAL_C = "revia-local-image:33333333-3333-3333-3333-333333333333";
const ASSET = "revia-asset:" + "a".repeat(64);
const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const PNG_2 = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 9, 9, 9]);
const JPEG = Uint8Array.from([255, 216, 255, 224, 0, 16]);

const bytesOf = (data: number[] | Uint8Array, type = "image/png") => new Blob([Uint8Array.from(data)], { type });

function docStore() {
  const docs = new Map<string, Y.Doc>();
  const get = (name: string) => {
    let doc = docs.get(name);
    if (!doc) docs.set(name, (doc = new Y.Doc()));
    return doc;
  };
  return { get, openDoc: async (name: string) => ({ doc: get(name), release: () => {} }) };
}

const image = (url: string, name = "pic.png") => ({ type: "image", props: { url, name, caption: "" }, children: [] });
const paragraph = (text: string) => ({ type: "paragraph", content: text });

function setBlocks(doc: Y.Doc, blocks: unknown[]) {
  blocksToYXmlFragment(headlessEditor(), blocks as HeadlessBlock[], doc.getXmlFragment("content"));
}

function blocksOf(doc: Y.Doc): HeadlessBlock[] {
  return yXmlFragmentToBlocks(headlessEditor(), doc.getXmlFragment("content")) as HeadlessBlock[];
}

/** Root page with a child page, both holding images. `images` maps url to the bytes the export can read. */
function build(images: Record<string, Blob>, rootBlocks: unknown[], childBlocks: unknown[] = []) {
  const store = docStore();
  const workspace = store.get("workspace");
  const root = createPage(workspace, { title: "Root", parentId: null, kind: "page", createdBy: "u" });
  const child = createPage(workspace, { title: "Child", parentId: root, kind: "page", createdBy: "u" });
  setBlocks(store.get(docName.page(root)), rootBlocks);
  setBlocks(store.get(docName.page(child)), childBlocks);
  const source: ExportSource = {
    pages: readPages(workspace),
    openDoc: store.openDoc,
    personName: (id) => id,
    readImage: async (url) => images[url],
  };
  return { source, root, child };
}

const text = (data: Uint8Array) => strFromU8(data);

describe("image export", () => {
  test("single-file HTML embeds the image as a data URL", async () => {
    const { source, root } = build({ [LOCAL_A]: bytesOf(PNG) }, [image(LOCAL_A)]);
    const file = await buildExport(source, root, { format: "html", includeSubpages: false });
    expect(file.fileName).toBe("Root.html");
    const html = text(file.data);
    expect(html).toContain(`src="data:image/png;base64,${btoa(String.fromCharCode(...PNG))}"`);
  });

  test("print HTML (PDF) embeds images too", async () => {
    const { source, root } = build({ [LOCAL_A]: bytesOf(PNG) }, [image(LOCAL_A)], [image(LOCAL_B)]);
    const file = await buildExport(source, root, { format: "pdf", includeSubpages: true });
    expect(text(file.data)).toContain('src="data:image/png;base64,');
  });

  test("a Markdown page with an uploaded image becomes a zip with an images folder", async () => {
    const { source, root } = build({ [LOCAL_A]: bytesOf(PNG) }, [paragraph("Hi"), image(LOCAL_A, "cat.png")]);
    const file = await buildExport(source, root, { format: "markdown", includeSubpages: false });
    expect(file.fileName).toBe("Root.zip");
    const zip = unzipSync(file.data);
    const images = Object.keys(zip).filter((n) => n.startsWith("images/"));
    expect(images).toHaveLength(1);
    expect(images[0]).toMatch(/^images\/[^/]+\.png$/);
    expect(zip[images[0]!]).toEqual(PNG);
    expect(text(zip["Root.md"]!)).toContain(`![cat.png](${images[0]})`);
    expect(Object.keys(zip)).toContain(MANIFEST_FILE);
  });

  test("a Markdown page without resolvable images stays a single file", async () => {
    const { source, root } = build({}, [paragraph("Hi"), image(LOCAL_A, "cat.png")]);
    const file = await buildExport(source, root, { format: "markdown", includeSubpages: false });
    expect(file.fileName).toBe("Root.md");
    expect(text(file.data)).toContain("cat");
    expect(text(file.data)).not.toContain("](");
  });

  test("pages in subfolders link to the images folder at the zip root", async () => {
    const { source, root } = build({ [LOCAL_A]: bytesOf(PNG), [LOCAL_B]: bytesOf(JPEG, "image/jpeg") }, [image(LOCAL_A)], [image(LOCAL_B)]);
    const zip = unzipSync((await buildExport(source, root, { format: "markdown", includeSubpages: true })).data);
    const names = Object.keys(zip);
    expect(names).toContain("Root.md");
    expect(names).toContain("Root/Child.md");
    const rootLink = /!\[[^\]]*\]\(([^)]+)\)/.exec(text(zip["Root.md"]!))![1]!;
    const childLink = /!\[[^\]]*\]\(([^)]+)\)/.exec(text(zip["Root/Child.md"]!))![1]!;
    expect(rootLink).toMatch(/^images\/[^/]+\.png$/);
    expect(childLink).toMatch(/^\.\.\/images\/[^/]+\.jpg$/);
    expect(zip[rootLink]).toEqual(PNG);
    expect(zip[childLink.slice(3)]).toEqual(JPEG);
  });

  test("HTML zips use relative image paths", async () => {
    const { source, root } = build({ [LOCAL_A]: bytesOf(PNG) }, [], [image(LOCAL_A)]);
    const zip = unzipSync((await buildExport(source, root, { format: "html", includeSubpages: true })).data);
    expect(text(zip["Root/Child.html"]!)).toMatch(/<img src="\.\.\/images\/[^"/]+\.png"/);
  });

  test("identical images are stored once", async () => {
    const { source, root } = build(
      { [LOCAL_A]: bytesOf(PNG), [LOCAL_B]: bytesOf(PNG), [ASSET]: bytesOf(PNG_2) },
      [image(LOCAL_A), image(LOCAL_B), image(ASSET)],
      [image(LOCAL_A)],
    );
    const zip = unzipSync((await buildExport(source, root, { format: "markdown", includeSubpages: true })).data);
    expect(Object.keys(zip).filter((n) => n.startsWith("images/"))).toHaveLength(2);
    const manifest = JSON.parse(text(zip[MANIFEST_FILE]!));
    expect(manifest.images[LOCAL_A]).toBe(manifest.images[LOCAL_B]);
    expect(manifest.images[ASSET]).not.toBe(manifest.images[LOCAL_A]);
  });

  test("an image whose bytes are missing keeps the text fallback and the export succeeds", async () => {
    const { source, root } = build({ [LOCAL_A]: bytesOf(PNG) }, [image(LOCAL_A, "ok.png"), image(LOCAL_C, "gone.png")]);
    source.readImage = async (url) => {
      if (url === LOCAL_C) throw new Error("offline");
      return bytesOf(PNG);
    };
    const zip = unzipSync((await buildExport(source, root, { format: "markdown", includeSubpages: false })).data);
    const md = text(zip["Root.md"]!);
    expect(md).toContain("![ok.png](images/");
    expect(md).toContain("gone");
    expect(md).not.toContain("revia-local-image");
    expect(JSON.parse(text(zip[MANIFEST_FILE]!)).images[LOCAL_C]).toBeUndefined();
  });

  test("non-image bytes are not exported", async () => {
    const { source, root } = build({ [LOCAL_A]: bytesOf(PNG, "text/html") }, [image(LOCAL_A)]);
    const file = await buildExport(source, root, { format: "html", includeSubpages: false });
    expect(text(file.data)).not.toContain("data:");
  });
});

describe("safeUrl", () => {
  test("still rejects data and script URLs from block content", () => {
    expect(safeUrl("data:image/png;base64,AAAA")).toBeNull();
    expect(safeUrl("javascript:alert(1)")).toBeNull();
  });

  test("a data URL written into a block is never passed through to HTML", async () => {
    const evil = "data:image/png;base64,AAAA";
    const { source, root } = build({}, [image(evil)]);
    const file = await buildExport(source, root, { format: "html", includeSubpages: false });
    expect(text(file.data)).not.toContain("data:image");
  });
});

describe("image import", () => {
  async function importZip(data: Uint8Array, saveImage?: ImportTarget["saveImage"]) {
    const store = docStore();
    const workspace = store.get("workspace");
    const roots = await runImport(planImport([{ name: "x.zip", data }]), {
      workspace, parentId: null, createdBy: "me", openDoc: store.openDoc, ...(saveImage ? { saveImage } : {}),
    });
    return { store, pages: readPages(workspace), roots };
  }

  test("export then import restores images through saveImage and rewrites the urls", async () => {
    const { source, root } = build(
      { [LOCAL_A]: bytesOf(PNG), [ASSET]: bytesOf(PNG_2) },
      [paragraph("Hi"), image(LOCAL_A, "a.png"), image(ASSET, "b.png")],
      [image(LOCAL_A, "again.png")],
    );
    const file = await buildExport(source, root, { format: "markdown", includeSubpages: true });
    const saved: { name: string; type: string; bytes: Uint8Array }[] = [];
    const { store, pages, roots } = await importZip(file.data, async (f) => {
      saved.push({ name: f.name, type: f.type, bytes: new Uint8Array(await f.arrayBuffer()) });
      return { url: `revia-local-image:new-${saved.length}` };
    });
    // The two distinct files are saved once each, even though LOCAL_A is used twice.
    expect(saved).toHaveLength(2);
    expect(saved.every((s) => s.type === "image/png")).toBe(true);
    expect(saved.map((s) => [...s.bytes]).sort()).toEqual([[...PNG], [...PNG_2]].sort());
    const rootBlocks = blocksOf(store.get(docName.page(roots[0]!)));
    const urls = rootBlocks.filter((b) => b.type === "image").map((b) => (b.props as { url: string }).url);
    expect(urls).toHaveLength(2);
    expect(urls.every((u) => u.startsWith("revia-local-image:new-"))).toBe(true);
    const childId = pages.find((p) => p.title === "Child")!.id;
    const childImage = blocksOf(store.get(docName.page(childId))).find((b) => b.type === "image")!;
    expect((childImage.props as { url: string }).url).toBe(urls[0]);
  });

  test("a failing image becomes text and does not abort the import", async () => {
    const { source, root } = build({ [LOCAL_A]: bytesOf(PNG), [LOCAL_B]: bytesOf(PNG_2) }, [image(LOCAL_A, "bad.png"), image(LOCAL_B, "good.png"), paragraph("tail")]);
    const file = await buildExport(source, root, { format: "markdown", includeSubpages: false });
    const { store, roots } = await importZip(file.data, async (f) => {
      if (new Uint8Array(await f.arrayBuffer())[10] === PNG[10]) throw new Error("too big");
      return { url: "revia-local-image:ok", name: "renamed.webp" };
    });
    const blocks = blocksOf(store.get(docName.page(roots[0]!)));
    expect(blocks.filter((b) => b.type === "image")).toHaveLength(1);
    expect(blocks.some((b) => b.type === "paragraph" && JSON.stringify(b.content).includes("tail"))).toBe(true);
    const kept = blocks.find((b) => b.type === "image")!.props as { url: string; name: string };
    expect(kept.name).toBe("renamed.webp");
    expect(JSON.stringify(blocks)).toMatch(/bad\.png|bad/);
  });

  test("without a saveImage target images fall back to text", async () => {
    const { source, root } = build({ [LOCAL_A]: bytesOf(PNG) }, [image(LOCAL_A, "x.png")]);
    const file = await buildExport(source, root, { format: "markdown", includeSubpages: false });
    const { store, roots } = await importZip(file.data);
    const blocks = blocksOf(store.get(docName.page(roots[0]!)));
    expect(blocks.some((b) => b.type === "image")).toBe(false);
  });

  test("old zips without the images mapping still import", async () => {
    const { source, root } = build({ [LOCAL_A]: bytesOf(PNG) }, [paragraph("Plain")]);
    const file = await buildExport(source, root, { format: "markdown", includeSubpages: true });
    const zip = unzipSync(file.data);
    const manifest = JSON.parse(text(zip[MANIFEST_FILE]!));
    delete manifest.images;
    manifest.unknownField = { keep: true };
    const { zipSync, strToU8 } = await import("fflate");
    zip[MANIFEST_FILE] = strToU8(JSON.stringify(manifest));
    const { roots } = await importZip(zipSync(zip));
    expect(roots).toHaveLength(1);
  });

  test("a Markdown zip without manifest picks up relative image links", async () => {
    const { zipSync, strToU8 } = await import("fflate");
    const data = zipSync({ "Page.md": strToU8("# Page\n\n![cat](images/cat.png)\n"), "images/cat.png": PNG });
    const saved: string[] = [];
    const { store, roots } = await importZip(data, async (f) => {
      saved.push(f.name);
      return { url: "revia-local-image:md" };
    });
    expect(saved).toEqual(["cat.png"]);
    const img = blocksOf(store.get(docName.page(roots[0]!))).find((b) => b.type === "image");
    expect((img?.props as { url?: string } | undefined)?.url).toBe("revia-local-image:md");
  });
});
