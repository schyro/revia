import type * as Y from "yjs";
import { createPage, docName } from "@revia/core";
import { acquireDoc } from "./docs";
import { translate } from "./i18n";
import { headlessEditor } from "./transfer/headless";
import { writePageContent } from "./transfer/import";

/** The quick search shortcut, as the sidebar shows it. */
const searchShortcut = /mac/i.test(navigator.platform) ? "⌘K" : "Ctrl+K";

/** Blocks of the guide in the current language, parsed from its Markdown. */
export function gettingStartedBlocks() {
  return headlessEditor().tryParseMarkdownToBlocks(translate("pages.gettingStartedGuide", { search: searchShortcut }));
}

/** Writes the guide into the (empty) doc of a page. Returns false if the page already has content. */
export function writeGettingStarted(doc: Y.Doc): boolean {
  let written = false;
  doc.transact(() => {
    written = writePageContent(doc, gettingStartedBlocks(), new Map());
  });
  return written;
}

/**
 * Creates the "Getting started" page at the top level of `workspace` and fills it with the guide.
 * The page entry exists when this returns its id; the content follows once the page doc has loaded.
 */
export function addGettingStartedPage(
  workspace: Y.Doc,
  createdBy: string,
  record: <T>(write: () => T) => T = (write) => write(),
): { id: string; filled: Promise<void> } {
  const id = record(() => createPage(workspace, { title: translate("pages.gettingStarted"), icon: "👋", parentId: null, kind: "page", createdBy }));
  const { doc, ready, release } = acquireDoc(docName.page(id));
  const filled = ready
    .then(() => void writeGettingStarted(doc))
    .catch((error: unknown) => console.warn("Could not write the getting started guide", error))
    .finally(() => release());
  return { id, filled };
}
