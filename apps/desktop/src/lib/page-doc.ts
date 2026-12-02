import { docName } from "@revia/core";
import { useDoc, type DocHandle } from "./docs";

/** The Yjs doc (and relay provider, when syncing) holding a page's editor content. Null until loaded. */
export function usePageDoc(pageId: string): DocHandle | null {
  return useDoc(docName.page(pageId));
}
