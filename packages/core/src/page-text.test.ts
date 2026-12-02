import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { blockNotePageFixture } from "./fixtures/blocknote-page";
import { extractPageText, foldText, makeSnippet, searchTokens, titleScore } from "./page-text";

declare const atob: (data: string) => string;

function fixtureDoc(): Y.Doc {
  const binary = atob(blockNotePageFixture);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, bytes);
  return doc;
}

describe("extractPageText", () => {
  it("reads every block of a page written by BlockNote, one line per block", () => {
    const { text, mentions } = extractPageText(fixtureDoc().getXmlFragment("content"));
    expect(text.split("\n")).toEqual([
      "Şirket planı",
      "Hello bold world and İstanbul link text",
      "first item",
      "nested item",
      "numbered",
      "const x = 1;",
      "cell A",
      "cell B",
    ]);
    expect(mentions).toEqual([]);
  });

  it("returns empty text for an empty fragment", () => {
    expect(extractPageText(new Y.Doc().getXmlFragment("content"))).toEqual({ text: "", mentions: [] });
  });

  it("collects mention nodes and keeps the text around them apart", () => {
    const doc = new Y.Doc();
    const fragment = doc.getXmlFragment("content");
    const paragraph = new Y.XmlElement("paragraph");
    fragment.insert(0, [paragraph]);
    const before = new Y.XmlText("Ask");
    const mention = new Y.XmlElement("mention");
    const after = new Y.XmlText("today about");
    const page = new Y.XmlElement("mention");
    const broken = new Y.XmlElement("mention");
    paragraph.insert(0, [before, mention, after, page, broken]);
    mention.setAttribute("kind", "person");
    mention.setAttribute("id", "42");
    mention.setAttribute("mentionId", "m1");
    mention.setAttribute("by", "7");
    mention.setAttribute("at", 1000 as unknown as string);
    page.setAttribute("kind", "page");
    page.setAttribute("id", "p1");
    broken.setAttribute("kind", "robot");

    const { text, mentions } = extractPageText(fragment);
    expect(text).toBe("Ask today about");
    expect(mentions).toEqual([
      { kind: "person", id: "42", mentionId: "m1", by: "7", at: 1000 },
      { kind: "page", id: "p1" },
    ]);
  });
});

describe("folding", () => {
  it("folds case, diacritics and Turkish i without changing length", () => {
    const text = "Şirket İSTANBUL Iğdır ılık Ölçü 😀 x";
    const folded = foldText(text);
    expect(folded).toBe("sirket istanbul igdir ilik olcu 😀 x");
    expect(folded.length).toBe(text.length);
  });

  it("splits queries into folded words", () => {
    expect(searchTokens('  Şirket-planı "quoted" a*b ')).toEqual(["sirket", "plani", "quoted", "a", "b"]);
    expect(searchTokens("  ")).toEqual([]);
  });

  it("scores title matches by position", () => {
    expect(titleScore("Şirket planı", ["sirket"])).toBe(3);
    expect(titleScore("Yeni şirket", ["sirket"])).toBe(2);
    expect(titleScore("Ortaklık", ["tak"])).toBe(1);
    expect(titleScore("Ortaklık", ["tak", "zzz"])).toBe(0);
    expect(titleScore("Anything", [])).toBe(1);
  });
});

describe("makeSnippet", () => {
  it("cuts a window around the first match and marks every match", () => {
    const body = `${"lorem ".repeat(30)}Şirket planı ve şirket bütçesi ${"ipsum ".repeat(30)}`;
    const snippet = makeSnippet(body, ["sirket"], 20);
    expect(snippet.text.startsWith("…")).toBe(true);
    expect(snippet.text.endsWith("…")).toBe(true);
    const marked = snippet.highlights.map(([a, b]) => snippet.text.slice(a, b));
    expect(marked).toEqual(["Şirket", "şirket"]);
  });

  it("returns the start of the body without a match", () => {
    expect(makeSnippet("short body", ["zzz"])).toEqual({ text: "short body", highlights: [] });
  });
});
