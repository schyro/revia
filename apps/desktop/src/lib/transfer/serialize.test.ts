// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import * as Y from "yjs";
import { yXmlFragmentToBlocks } from "@blocknote/core/yjs";
import { blockNotePageFixture } from "../../../../../packages/core/src/fixtures/blocknote-page";
import { headlessEditor } from "./headless";
import {
  blocksToHtml,
  blocksToMarkdown,
  escapeHtml,
  htmlDocument,
  type Blocks,
  type SerializeContext,
} from "./serialize";

const ctx: SerializeContext = {
  pageHref: (id) => (id === "p1" ? "Folder/My%20Page%20%281%29.md" : null),
  pageTitle: (id) => (id === "p1" ? "My Page" : id === "p2" ? "Other [page]" : "Untitled"),
  personName: (id) => (id === "u1" ? "octocat" : id),
};

type Style = Record<string, unknown>;
const t = (text: string, styles: Style = {}) => ({ type: "text", text, styles });
const link = (href: string, ...content: ReturnType<typeof t>[]) => ({ type: "link", href, content });
const mention = (kind: "person" | "page", id: string) => ({
  type: "mention",
  props: { kind, id, mentionId: "m", by: "u1", at: 0 },
});
function block(type: string, props: Record<string, unknown> = {}, content: unknown[] | object = [], children: unknown[] = []) {
  return { id: "x", type, props, content, children };
}
const blocks = (...b: unknown[]) => b as unknown as Blocks;
const para = (...content: unknown[]) => block("paragraph", {}, content);
const md = (...b: unknown[]) => blocksToMarkdown(blocks(...b), ctx);
const html = (...b: unknown[]) => blocksToHtml(blocks(...b), ctx);
const cells = (rows: unknown[][][]) => ({
  type: "tableContent",
  columnWidths: [],
  rows: rows.map((cs) => ({ cells: cs })),
});
const parse = (h: string) => new DOMParser().parseFromString(h, "text/html");

describe("markdown blocks", () => {
  test("headings at every level, toggle headings as normal headings", () => {
    expect(md(block("heading", { level: 1 }, [t("A")]), block("heading", { level: 3, isToggleable: true }, [t("B")]), block("heading", { level: 6 }, [t("C")]))).toBe(
      "# A\n\n### B\n\n###### C\n",
    );
  });

  test("paragraphs are separated by blank lines and empty ones vanish", () => {
    expect(md(para(t("one")), para(), para(t("two")))).toBe("one\n\ntwo\n");
    expect(md()).toBe("");
    expect(md(para())).toBe("");
  });

  test("hard breaks inside a paragraph", () => {
    expect(md(para(t("a\nb")))).toBe("a\\\nb\n");
  });

  test("line breaks at the end of a block are left out, those inside it stay", () => {
    expect(md(para(t("a\nb\n")))).toBe("a\\\nb\n");
    expect(md(para(t("a", { bold: true }), t("\n", { bold: true }), t(" \n")), para(t("b")))).toBe("**a**\n\nb\n");
    expect(md(block("checkListItem", {}, [t("a\n")], [block("checkListItem", {}, [t("b\n\n")])]))).toBe("- [ ] a\n  - [ ] b\n");
    expect(md(block("quote", {}, [t("a\n")]), block("table", {}, cells([[[t("x\n")]]])))).toBe("> a\n\n| x |\n| --- |\n");
    expect(md(para(mention("person", "u1"), t("\n")))).toBe("@octocat\n");
    expect(md(para(t("\n")))).toBe("");
    // Code keeps its own line breaks, and a plain space at the end is no break.
    expect(md(block("codeBlock", { language: "" }, [t("a\n")]))).toBe("```\na\n\n```\n");
    expect(md(para(t("a "), link("https://x.test", t("b")), t(" ")))).toBe("a [b](https://x.test) \n");
  });

  test("bullet, numbered, check and toggle items", () => {
    expect(
      md(
        block("bulletListItem", {}, [t("a")]),
        block("toggleListItem", {}, [t("b")]),
        block("checkListItem", { checked: false }, [t("c")]),
        block("checkListItem", { checked: true }, [t("d")]),
      ),
    ).toBe("- a\n- b\n- [ ] c\n- [x] d\n");
  });

  test("numbered items respect start on the first item and restart after other blocks", () => {
    expect(
      md(
        block("numberedListItem", { start: 4 }, [t("a")]),
        block("numberedListItem", {}, [t("b")]),
        para(t("x")),
        block("numberedListItem", {}, [t("c")]),
      ),
    ).toBe("4. a\n5. b\n\nx\n\n1. c\n");
  });

  test("nested children indent under list items, numbered ones by marker width", () => {
    const out = md(
      block("bulletListItem", {}, [t("a")], [block("bulletListItem", {}, [t("b")], [block("checkListItem", { checked: true }, [t("c")])])]),
      block("numberedListItem", {}, [t("n")], [block("bulletListItem", {}, [t("m")])]),
    );
    expect(out).toBe("- a\n  - b\n    - [x] c\n\n1. n\n   - m\n");
  });

  test("a non-list child of a list item is separated by a blank line so it cannot merge into the item", () => {
    expect(md(block("bulletListItem", {}, [t("a")], [para(t("child"))]))).toBe("- a\n\n  child\n");
  });

  test("children of paragraphs, headings and quotes follow as normal blocks", () => {
    expect(md(block("paragraph", {}, [t("p")], [para(t("c1"))]), block("heading", { level: 2 }, [t("h")], [para(t("c2"))]))).toBe(
      "p\n\nc1\n\n## h\n\nc2\n",
    );
    expect(md(block("quote", {}, [t("q")], [para(t("c3"))]))).toBe("> q\n\nc3\n");
  });

  test("quotes, multi-line quotes and dividers", () => {
    expect(md(block("quote", {}, [t("a\nb")]), block("divider"))).toBe("> a\\\n> b\n\n---\n");
  });

  test("code blocks keep language, longer fence than any backtick run, and no escaping", () => {
    expect(md(block("codeBlock", { language: "ts" }, [t("const a = `x`; // *_*")]))).toBe("```ts\nconst a = `x`; // *_*\n```\n");
    expect(md(block("codeBlock", { language: "text" }, [t("```\nfence\n```")]))).toBe("````text\n```\nfence\n```\n````\n");
    expect(md(block("codeBlock", { language: "ts`\nx" }, [t("a")]))).toBe("```tsx\na\n```\n");
    expect(md(block("codeBlock", { language: "" }, []))).toBe("```\n```\n");
  });

  test("tables: first row is the header, pipes are escaped, ragged rows are padded", () => {
    const table = block("table", {}, cells([[[t("a|b")], [t("c")]], [[t("1")]], [[t("x", { bold: true })], [t("y")]]]));
    expect(md(table)).toBe("| a\\|b | c |\n| --- | --- |\n| 1 |  |\n| **x** | y |\n");
  });

  test("tables accept tableCell objects", () => {
    const cell = (text: string) => ({ type: "tableCell", content: [t(text)], props: { colspan: 1, rowspan: 1 } });
    expect(md(block("table", {}, { type: "tableContent", columnWidths: [], rows: [{ cells: [cell("h1"), cell("h2")] }, { cells: [cell("a"), cell("b")] }] }))).toBe(
      "| h1 | h2 |\n| --- | --- |\n| a | b |\n",
    );
  });

  test("images use the caption or name as alt text, other media become links", () => {
    expect(md(block("image", { url: "https://x.test/a.png", caption: "Cap", name: "a.png" }))).toBe("![Cap](https://x.test/a.png)\n");
    expect(md(block("image", { url: "https://x.test/a b.png", name: "a.png" }))).toBe("![a.png](https://x.test/a%20b.png)\n");
    expect(md(block("video", { url: "https://x.test/v.mp4", name: "Clip" }))).toBe("[Clip](https://x.test/v.mp4)\n");
    expect(md(block("audio", { url: "https://x.test/a.mp3" }))).toBe("[https://x.test/a.mp3](https://x.test/a.mp3)\n");
    expect(md(block("file", { url: "https://x.test/f.pdf", name: "f.pdf" }))).toBe("[f.pdf](https://x.test/f.pdf)\n");
  });

  test("unsafe media URLs and link schemes are dropped", () => {
    expect(md(block("image", { url: "javascript:alert(1)", name: "x" }))).toBe("x\n");
    expect(md(para(link("javascript:alert(1)", t("click"))))).toBe("click\n");
    expect(md(para(link("jav\nascript:alert(1)", t("click"))))).toBe("click\n");
  });
});

describe("markdown inline", () => {
  test("styles", () => {
    expect(md(para(t("a", { bold: true }), t(" b ", {}), t("c", { italic: true }), t(" "), t("d", { strike: true }), t(" "), t("e", { code: true })))).toBe(
      "**a** b *c* ~~d~~ `e`\n",
    );
    expect(md(para(t("u", { underline: true })))).toBe("<u>u</u>\n");
  });

  test("colors are dropped", () => {
    expect(md(para(t("x", { textColor: "red", backgroundColor: "blue" })))).toBe("x\n");
  });

  test("overlapping styles nest", () => {
    expect(md(para(t("ab", { bold: true }), t("cd", { bold: true, italic: true })))).toBe("**ab*cd***\n");
  });

  test("whitespace stays outside the markers", () => {
    expect(md(para(t("a "), t(" b ", { bold: true }), t(" c")))).toBe("a  **b**  c\n");
  });

  test("inline code with backticks", () => {
    expect(md(para(t("a`b", { code: true })))).toBe("``a`b``\n");
    expect(md(para(t("`a", { code: true })))).toBe("`` `a ``\n");
    expect(md(para(t("a\nb", { code: true })))).toBe("`a b`\n");
  });

  test("links, including parentheses and spaces in the href", () => {
    expect(md(para(link("https://x.test/a_(b) c", t("t", { bold: true }))))).toBe("[**t**](https://x.test/a_%28b%29%20c)\n");
  });

  test("mentions", () => {
    expect(md(para(mention("person", "u1"), t(" and "), mention("person", "u9")))).toBe("@octocat and @u9\n");
    expect(md(para(mention("page", "p1")))).toBe("[My Page](Folder/My%20Page%20%281%29.md)\n");
    expect(md(para(mention("page", "p2")))).toBe("Other \\[page\\]\n");
  });

  test("special characters in plain text are escaped", () => {
    expect(md(para(t("a *b* _c_ `d` [e] <f> ~g~ \\h &amp; i")))).toBe("a \\*b\\* \\_c\\_ \\`d\\` \\[e\\] \\<f> \\~g\\~ \\\\h &amp; i\n");
  });

  test("line starts that would become blocks are escaped", () => {
    expect(md(para(t("# h")))).toBe("\\# h\n");
    expect(md(para(t("1. x")))).toBe("1\\. x\n");
    expect(md(para(t("- x")))).toBe("\\- x\n");
    expect(md(para(t("> x")))).toBe("\\> x\n");
    expect(md(para(t("---")))).toBe("\\---\n");
    expect(md(para(t("a\n+ b")))).toBe("a\\\n\\+ b\n");
    expect(md(block("bulletListItem", {}, [t("- x")]))).toBe("- \\- x\n");
    expect(md(para(t("#hashtag and 2024.")))).toBe("#hashtag and 2024.\n");
  });
});

describe("html blocks", () => {
  test("headings, paragraphs, empty paragraph, divider", () => {
    expect(html(block("heading", { level: 2 }, [t("A")]), para(t("p")), para(), block("divider"))).toBe("<h2>A</h2><p>p</p><p><br></p><hr>");
  });

  test("lists group into ul and ol with nesting, checkboxes and start", () => {
    expect(
      html(
        block("bulletListItem", {}, [t("a")], [block("bulletListItem", {}, [t("b")])]),
        block("toggleListItem", {}, [t("t")]),
        block("checkListItem", { checked: true }, [t("c")]),
        block("checkListItem", { checked: false }, [t("d")]),
        block("numberedListItem", { start: 3 }, [t("n")]),
        block("numberedListItem", {}, [t("m")]),
      ),
    ).toBe(
      '<ul><li>a<ul><li>b</li></ul></li><li>t</li><li class="check"><input type="checkbox" disabled checked> c</li>' +
        '<li class="check"><input type="checkbox" disabled> d</li></ul><ol start="3"><li>n</li><li>m</li></ol>',
    );
  });

  test("quote, code block and children of other blocks", () => {
    expect(html(block("quote", {}, [t("q")]))).toBe("<blockquote><p>q</p></blockquote>");
    expect(html(block("codeBlock", { language: "ts" }, [t("a < b")]))).toBe('<pre><code class="language-ts">a &lt; b</code></pre>');
    expect(html(block("codeBlock", { language: "text" }, [t("x")]))).toBe("<pre><code>x</code></pre>");
    expect(html(block("paragraph", {}, [t("p")], [para(t("c"))]))).toBe('<p>p</p><div class="children"><p>c</p></div>');
  });

  test("tables use thead for header rows and tbody otherwise", () => {
    const content = { ...cells([[[t("h1")], [t("h2")]], [[t("a")], [t("b", { bold: true })]]]), headerRows: 1 };
    expect(html(block("table", {}, content))).toBe(
      "<table><thead><tr><th>h1</th><th>h2</th></tr></thead><tbody><tr><td>a</td><td><strong>b</strong></td></tr></tbody></table>",
    );
    expect(html(block("table", {}, cells([[[t("a")]]])))).toBe("<table><tbody><tr><td>a</td></tr></tbody></table>");
    const span = { type: "tableCell", content: [t("s")], props: { colspan: 2, rowspan: 1, textAlignment: "right" } };
    expect(html(block("table", {}, { type: "tableContent", columnWidths: [], rows: [{ cells: [span] }] }))).toBe(
      '<table><tbody><tr><td colspan="2" class="align-right">s</td></tr></tbody></table>',
    );
  });

  test("media with captions", () => {
    expect(html(block("image", { url: "https://x.test/a.png", caption: "A <b>", name: "n" }))).toBe(
      '<figure><img src="https://x.test/a.png" alt="A &lt;b&gt;"><figcaption>A &lt;b&gt;</figcaption></figure>',
    );
    expect(html(block("video", { url: "https://x.test/v.mp4" }))).toBe('<figure><video src="https://x.test/v.mp4" controls></video></figure>');
    expect(html(block("audio", { url: "https://x.test/a.mp3", caption: "c" }))).toBe(
      '<figure><audio src="https://x.test/a.mp3" controls></audio><figcaption>c</figcaption></figure>',
    );
    expect(html(block("file", { url: "https://x.test/f.pdf", name: "f.pdf" }))).toBe(
      '<p class="file"><a href="https://x.test/f.pdf" rel="noopener noreferrer">f.pdf</a></p>',
    );
  });

  test("alignment and block colors come from fixed sets", () => {
    expect(html(block("paragraph", { textAlignment: "center", textColor: "red", backgroundColor: "blue" }, [t("x")]))).toBe(
      '<p class="align-center" style="color:#e03e3e;background-color:#ddebf1">x</p>',
    );
    expect(html(block("paragraph", { textAlignment: 'x" onclick="y', textColor: "red;x:y" }, [t("x")]))).toBe("<p>x</p>");
  });
});

describe("html inline", () => {
  test("styles and colors", () => {
    expect(html(para(t("a", { bold: true, italic: true, underline: true, strike: true, code: true })))).toBe(
      "<p><strong><em><s><u><code>a</code></u></s></em></strong></p>",
    );
    expect(html(para(t("c", { textColor: "green", backgroundColor: "pink" })))).toBe('<p><span style="color:#0f7b6c;background-color:#f4dfeb">c</span></p>');
    expect(html(para(t("c", { textColor: "default", backgroundColor: "nonsense" })))).toBe("<p>c</p>");
    expect(html(para(t("a\nb")))).toBe("<p>a<br>b</p>");
  });

  test("links and mentions", () => {
    expect(html(para(link("https://x.test/?a=1&b=2", t("l"))))).toBe('<p><a href="https://x.test/?a=1&amp;b=2" rel="noopener noreferrer">l</a></p>');
    expect(html(para(link("mailto:a@b.test", t("m"))))).toBe('<p><a href="mailto:a@b.test" rel="noopener noreferrer">m</a></p>');
    expect(html(para(mention("person", "u1")))).toBe('<p><span class="mention">@octocat</span></p>');
    expect(html(para(mention("page", "p1")))).toBe('<p><a class="mention" href="Folder/My%20Page%20%281%29.md">My Page</a></p>');
    expect(html(para(mention("page", "p2")))).toBe('<p><span class="mention">Other [page]</span></p>');
  });
});

describe("html escaping and injection", () => {
  test("escapeHtml", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  });

  test("text, code, names and titles are escaped", () => {
    const evil = "<script>alert(1)</script>";
    const out = html(para(t(evil)), block("codeBlock", { language: "ts" }, [t(evil)]), para(mention("person", evil)), para(mention("page", evil)));
    expect(out).not.toContain("<script>");
    expect(parse(out).querySelector("script")).toBeNull();
    expect(out).toContain("&lt;script&gt;");
  });

  test("javascript: links and media sources are removed", () => {
    for (const href of ["javascript:alert(1)", " JavaScript:alert(1)", "java\tscript:alert(1)", "data:text/html,<script>x</script>", "vbscript:x"]) {
      const out = html(para(link(href, t("click"))), block("image", { url: href, caption: "c" }), block("video", { url: href }), block("file", { url: href, name: "f" }));
      const doc = parse(out);
      expect(doc.querySelector("a")).toBeNull();
      expect(doc.querySelector("[src]")).toBeNull();
      expect(doc.querySelector("[href]")).toBeNull();
      expect(out).toContain("click");
    }
  });

  test("attribute breakouts in hrefs, image URLs and code languages stay inert", () => {
    const out = html(
      para(link('https://x.test/"><img src=x onerror=alert(1)>', t("l"))),
      block("image", { url: 'https://x.test/a.png" onerror="alert(1)', caption: 'c" onload="x', name: "n" }),
      block("codeBlock", { language: 'ts"><script>alert(1)</script>' }, [t("x")]),
    );
    const doc = parse(out);
    expect(doc.querySelector("script")).toBeNull();
    expect(doc.querySelector("[onerror]")).toBeNull();
    expect(doc.querySelector("[onload]")).toBeNull();
    expect(doc.querySelectorAll("img")).toHaveLength(1);
    expect(doc.querySelector("img")?.getAttribute("src")).toBe('https://x.test/a.png" onerror="alert(1)');
    expect(doc.querySelector("code")?.className).toBe("language-tsscriptalert1script");
  });
});

describe("htmlDocument", () => {
  test("is a standalone document with escaped title, CSS and the body inserted as is", () => {
    const doc = htmlDocument("A <b> & c", "<p>body</p>");
    expect(doc.startsWith("<!doctype html>")).toBe(true);
    expect(doc).toContain('<meta charset="utf-8">');
    expect(doc).toContain("<title>A &lt;b&gt; &amp; c</title>");
    expect(doc).toContain("<p>body</p>");
    expect(doc).toContain("@media print");
    expect(doc).toContain(".page-break { break-before: page; }");
    const parsed = parse(doc);
    expect(parsed.title).toBe("A <b> & c");
    expect(parsed.querySelector("body > p")?.textContent).toBe("body");
  });
});

// ---------------------------------------------------------------------------------------------
// Round trips through BlockNote's Markdown parser
// ---------------------------------------------------------------------------------------------

type Sig = { type: string; props: Record<string, unknown>; content: unknown; children: Sig[] };

function inlineSig(content: unknown): unknown {
  const out: { text: string; styles: string; href?: string }[] = [];
  const add = (text: string, styles: Record<string, unknown>, href?: string) => {
    const key = Object.keys(styles).filter((k) => styles[k]).sort().join(",");
    const last = out[out.length - 1];
    if (last && last.styles === key && last.href === href) last.text += text;
    else out.push({ text, styles: key, ...(href === undefined ? {} : { href }) });
  };
  for (const c of (Array.isArray(content) ? content : []) as { type: string; text?: string; styles?: Record<string, unknown>; href?: string; content?: { text: string; styles: Record<string, unknown> }[] }[]) {
    if (c.type === "text") add(c.text ?? "", c.styles ?? {});
    else if (c.type === "link") for (const r of c.content ?? []) add(r.text, r.styles, c.href);
  }
  return out;
}

/** Reduces blocks to the type, text and props that Markdown can carry (ids, colors and spans are ignored). */
function sig(list: Blocks): Sig[] {
  return (list as unknown as { type: string; props: Record<string, unknown>; content: unknown; children: unknown[] }[]).map((b) => {
    const props: Record<string, unknown> = {};
    if (b.type === "heading") props.level = b.props.level;
    if (b.type === "numberedListItem") props.start = b.props.start ?? 1;
    if (b.type === "checkListItem") props.checked = Boolean(b.props.checked);
    if (b.type === "codeBlock") props.language = b.props.language;
    if (b.type === "image") props.url = b.props.url;
    let content: unknown;
    if (b.type === "table") {
      const rows = (b.content as { rows: { cells: unknown[] }[] }).rows;
      content = rows.map((r) => r.cells.map((c) => inlineSig(Array.isArray(c) ? c : (c as { content: unknown }).content)));
    } else if (b.type === "image") {
      content = (b.props.caption as string) || (b.props.name as string);
    } else {
      content = inlineSig(b.content);
    }
    return { type: b.type, props, content, children: sig(b.children as unknown as Blocks) };
  });
}

describe("Markdown round trip", () => {
  // Not in the round-trip set because Markdown cannot carry them: text/background colors, toggle items
  // and toggle headings (they come back as plain bullets and headings), empty paragraphs, and block
  // alignment. Parser quirks worked around here: an image's alt text lands in `name` (not `caption`),
  // `start` of a numbered run is lost when its first item has children, `&amp;`-style entities stay
  // literal, and a hard break gains a space after the newline. Underline (`<u>`) does survive.
  const original = blocks(
    block("heading", { level: 1 }, [t("Title")]),
    block("heading", { level: 3 }, [t("Third")]),
    para(t("Plain "), t("bold", { bold: true }), t(" "), t("italic", { italic: true }), t(" "), t("strike", { strike: true }), t(" "), t("code", { code: true }), t(" "), t("under", { underline: true }), t(" "), link("https://example.com/a", t("link")), t(".")),
    para(t("both", { bold: true, italic: true }), t(" and "), link("https://example.com/b", t("styled", { bold: true }))),
    para(t("# not a heading, 1. not a list, *not italic*, _x_, [not a link](y), <b>, \\ and `ticks`")),
    block("bulletListItem", {}, [t("a")], [block("bulletListItem", {}, [t("a1")], [block("bulletListItem", {}, [t("a11")])]), block("numberedListItem", {}, [t("a2")])]),
    block("bulletListItem", {}, [t("b")]),
    block("numberedListItem", { start: 3 }, [t("three")]),
    block("numberedListItem", {}, [t("four")], [block("bulletListItem", {}, [t("under four")])]),
    block("checkListItem", { checked: false }, [t("todo")]),
    block("checkListItem", { checked: true }, [t("done")], [block("checkListItem", { checked: false }, [t("sub")])]),
    block("quote", {}, [t("quoted "), t("bold", { bold: true })]),
    block("codeBlock", { language: "ts" }, [t("const a = `x`;\n\nreturn *a*;")]),
    block("table", {}, cells([[[t("h1")], [t("h|2", { bold: true })]], [[t("a")], [t("b "), link("https://example.com/c", t("c"))]]])),
    block("divider"),
    block("image", { url: "https://example.com/i.png", name: "alt text" }),
    para(t("end")),
  );

  test("serialize -> parse -> serialize is stable and keeps types, text and props", () => {
    const first = blocksToMarkdown(original, ctx);
    const parsed = headlessEditor().tryParseMarkdownToBlocks(first) as unknown as Blocks;
    expect(blocksToMarkdown(parsed, ctx)).toBe(first);
    expect(sig(parsed)).toEqual(sig(original));
  });

  test("escaped special characters come back as literal text", () => {
    const literal = "# a 1. b *c* _d_ [e](f) <g> \\ `h` ~i~ &amp; | j";
    const first = blocksToMarkdown(blocks(para(t(literal))), ctx);
    const parsed = headlessEditor().tryParseMarkdownToBlocks(first) as unknown as Blocks;
    expect(sig(parsed)).toEqual([{ type: "paragraph", props: {}, content: [{ text: literal, styles: "" }], children: [] }]);
  });

  test("line-start escapes survive the parser", () => {
    for (const text of ["# h", "1. x", "- x", "> x", "---", "+ x", "10) x"]) {
      const first = blocksToMarkdown(blocks(para(t(text))), ctx);
      const parsed = headlessEditor().tryParseMarkdownToBlocks(first) as unknown as Blocks;
      expect(sig(parsed), text).toEqual([{ type: "paragraph", props: {}, content: [{ text, styles: "" }], children: [] }]);
    }
  });

});

// ---------------------------------------------------------------------------------------------
// Real BlockNote editor output
// ---------------------------------------------------------------------------------------------

describe("fixture written by the real editor", () => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Uint8Array.from(atob(blockNotePageFixture), (c) => c.charCodeAt(0)));
  const fixtureBlocks = yXmlFragmentToBlocks(headlessEditor(), doc.getXmlFragment("content"));

  test("markdown", () => {
    const out = blocksToMarkdown(fixtureBlocks, ctx);
    expect(out).toContain("# Şirket planı\n");
    expect(out).toContain("**bold**");
    expect(out).toContain("*İstanbul*");
    expect(out).toContain("[link text](https://example.com)");
    expect(out).toMatch(/^- first item\n {2}- nested item$/m);
    expect(out).toContain("1. numbered");
    expect(out).toContain("   ```text\n   const x = 1;\n   ```");
    expect(out).toContain("   | cell A | cell B |\n   | --- | --- |\n");
    expect(out.endsWith("\n")).toBe(true);
    expect(out.endsWith("\n\n")).toBe(false);
  });

  test("html", () => {
    const out = blocksToHtml(fixtureBlocks, ctx);
    const parsed = parse(out);
    expect(parsed.querySelector("h1")?.textContent).toBe("Şirket planı");
    expect(parsed.querySelector("strong")?.textContent).toBe("bold");
    expect(parsed.querySelector("em")?.textContent).toBe("İstanbul");
    expect(parsed.querySelector("a")?.getAttribute("href")).toBe("https://example.com");
    expect(parsed.querySelector("ul ul li")?.textContent).toBe("nested item");
    expect(parsed.querySelector("ol li")?.firstChild?.textContent).toBe("numbered");
    expect(parsed.querySelector("pre code")?.textContent).toBe("const x = 1;");
    expect([...parsed.querySelectorAll("table td")].map((c) => c.textContent)).toEqual(["cell A", "cell B"]);
  });
});
