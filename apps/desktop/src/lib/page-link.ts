import type { useNavigate } from "@tanstack/react-router";
import { translate } from "./i18n";
import { activeTeamspace, useSession, type Teamspace } from "./session";
import { showError, showToast } from "./toast";
import { toAppLink, toWebLink } from "./web-link";

/**
 * A link to a page of a teamspace. Like an invite it gives no access, and it never joins
 * anything: it only opens pages of teamspaces that are already on this device.
 *
 * Link form: `revia://page?repo=<numeric repo id>&name=<owner/repo>&id=<page id>`,
 * copied as an https link (`web-link.ts`).
 */
export type PageLink = { repoId: number; fullName: string; pageId: string };

const FULL_NAME = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const PAGE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function buildPageLink(teamspace: Teamspace, pageId: string): string {
  const params = new URLSearchParams({ repo: String(teamspace.repoId), name: teamspace.fullName, id: pageId });
  return `revia://page?${params.toString()}`;
}

/** Reads a page link in its app or web form, or returns null for anything that is not a valid one. */
export function parsePageLink(text: string): PageLink | null {
  const raw = toAppLink(text);
  if (raw.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const target = url.host || url.pathname.replace(/^\/+/, "");
  if (url.protocol !== "revia:" || target.replace(/\/+$/, "") !== "page") return null;
  const repoText = url.searchParams.get("repo") ?? "";
  const repoId = /^\d{1,15}$/.test(repoText) ? Number(repoText) : 0;
  const fullName = url.searchParams.get("name") ?? "";
  const pageId = url.searchParams.get("id") ?? "";
  if (repoId <= 0 || !FULL_NAME.test(fullName) || !PAGE_ID.test(pageId)) return null;
  return { repoId, fullName, pageId };
}

/** The link to a page of the open teamspace; null in local notes, which nobody else can open. */
export function pageLinkOf(pageId: string): string | null {
  const teamspace = activeTeamspace();
  return teamspace && buildPageLink(teamspace, pageId);
}

export function copyPageLink(pageId: string): void {
  const link = pageLinkOf(pageId);
  if (!link) return;
  navigator.clipboard.writeText(toWebLink(link)).then(
    () => showToast({ message: translate("toast.linkCopied") }),
    (error: unknown) => {
      console.error("Could not copy to the clipboard", error);
      showError(translate("toast.copyFailed"));
    },
  );
}

/** Opens the page, switching to its teamspace first when that one is on this device. */
export function openPageLink(link: PageLink, navigate: ReturnType<typeof useNavigate>): void {
  const { teamspaces, activeRepoId, setActive } = useSession.getState();
  if (!teamspaces.some((t) => t.repoId === link.repoId)) {
    showError(translate("pages.linkUnknownTeamspace", { name: link.fullName }));
    return;
  }
  if (link.repoId !== activeRepoId) setActive(link.repoId);
  void navigate({ to: "/p/$pageId", params: { pageId: link.pageId } });
}
