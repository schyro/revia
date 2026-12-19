import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildPageLink, openPageLink, parsePageLink } from "./page-link";
import { useSession } from "./session";
import { clearToasts, useToasts } from "./toast";

const teamspace = { repoId: 42, fullName: "acme/notes" };
const link = { ...teamspace, pageId: "b649bab6-00fc-497e-ac17-ff070574f5df" };

describe("page links", () => {
  it("round-trips a link", () => {
    expect(parsePageLink(buildPageLink(teamspace, link.pageId))).toEqual(link);
    expect(parsePageLink(`  revia://page/?repo=42&name=acme%2Fnotes&id=${link.pageId} `)).toEqual(link);
  });

  it("rejects anything else", () => {
    for (const text of [
      "",
      "not a link",
      "https://page?repo=42&name=acme%2Fnotes&id=a",
      "revia://join?repo=42&name=acme%2Fnotes&id=a",
      "revia://page?repo=0&name=acme%2Fnotes&id=a",
      "revia://page?repo=4e2&name=acme%2Fnotes&id=a",
      "revia://page?repo=42&name=acme&id=a",
      "revia://page?repo=42&name=acme%2Fnotes",
      "revia://page?repo=42&name=acme%2Fnotes&id=..%2F..%2Ftrash",
      `revia://page?repo=42&name=acme%2Fnotes&id=${"a".repeat(65)}`,
    ]) {
      expect(parsePageLink(text), text).toBeNull();
    }
  });
});

describe("opening a page link", () => {
  beforeEach(() => {
    clearToasts();
    useSession.setState({ teamspaces: [{ repoId: 7, fullName: "acme/other" }, teamspace], activeRepoId: 7 });
  });

  it("switches to the page's teamspace", () => {
    const navigate = vi.fn();
    openPageLink(link, navigate);
    expect(useSession.getState().activeRepoId).toBe(42);
    expect(navigate).toHaveBeenCalledWith({ to: "/p/$pageId", params: { pageId: link.pageId } });
  });

  it("only warns when the teamspace is not on this device", () => {
    const navigate = vi.fn();
    openPageLink({ ...link, repoId: 99 }, navigate);
    expect(navigate).not.toHaveBeenCalled();
    expect(useSession.getState().activeRepoId).toBe(7);
    expect(useSession.getState().teamspaces).toHaveLength(2);
    expect(useToasts.getState().toasts[0]).toMatchObject({ tone: "error" });
  });
});
