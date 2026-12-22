import { describe, expect, it } from "vitest";
import { buildInvite, parseInvite } from "./invite";
import { buildPageLink, parsePageLink } from "./page-link";
import { toWebLink, WEB_LINK_BASE } from "./web-link";

describe("web links", () => {
  const teamspace = { repoId: 42, fullName: "acme/notes" };
  const invite = { ...teamspace, relay: "https://relay.example.dev" };

  it("keeps the details after the # so the website never receives them", () => {
    const url = new URL(toWebLink(buildPageLink(teamspace, "abc")));
    expect(url.origin + url.pathname).toBe(WEB_LINK_BASE);
    expect(url.search).toBe("");
    expect(url.hash).toBe("#page?repo=42&name=acme%2Fnotes&id=abc");
  });

  it("reads page links and invites back", () => {
    expect(parsePageLink(` ${toWebLink(buildPageLink(teamspace, "abc"))}\n`)).toEqual({ ...teamspace, pageId: "abc" });
    expect(parseInvite(` ${toWebLink(buildInvite(invite))}\n`)).toEqual(invite);
  });

  it("does not mix up kinds or accept other sites", () => {
    expect(parseInvite(toWebLink(buildPageLink(teamspace, "abc")))).toBeNull();
    expect(parsePageLink(toWebLink(buildInvite(invite)))).toBeNull();
    expect(parsePageLink("https://example.com/revia/open/#page?repo=42&name=acme%2Fnotes&id=abc")).toBeNull();
  });
});
