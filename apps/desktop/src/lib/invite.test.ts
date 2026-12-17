import { describe, expect, it } from "vitest";
import { buildInvite, parseInvite } from "./invite";

describe("invite links", () => {
  const invite = { relay: "https://relay.example.dev", repoId: 123456, fullName: "acme/team-notes" };

  it("round-trips", () => {
    expect(parseInvite(buildInvite(invite))).toEqual(invite);
    expect(parseInvite(`  ${buildInvite(invite)}\n`)).toEqual(invite);
  });

  it("normalizes the relay and accepts a local relay over http", () => {
    expect(parseInvite("revia://join?relay=https%3A%2F%2Frelay.example.dev%2F&repo=1&name=a%2Fb")?.relay).toBe("https://relay.example.dev");
    expect(parseInvite("revia://join?relay=http%3A%2F%2Flocalhost%3A8787&repo=1&name=a%2Fb")?.relay).toBe("http://localhost:8787");
  });

  it("rejects relays sign-in would refuse", () => {
    for (const relay of [
      "http://relay.example.dev",
      "https://user:pass@relay.example.dev",
      "https://relay.example.dev/path",
      "https://relay.example.dev/?x=1",
      "javascript:alert(1)",
      "file:///C:/x",
      "",
    ]) {
      expect(parseInvite(buildInvite({ ...invite, relay })), relay).toBeNull();
    }
  });

  it("rejects malformed links", () => {
    expect(parseInvite("https://example.com/join?relay=https%3A%2F%2Fa.dev&repo=1&name=a%2Fb")).toBeNull();
    expect(parseInvite("revia://other?relay=https%3A%2F%2Fa.dev&repo=1&name=a%2Fb")).toBeNull();
    expect(parseInvite(buildInvite({ ...invite, repoId: 0 }))).toBeNull();
    expect(parseInvite("revia://join?relay=https%3A%2F%2Fa.dev&repo=1e3&name=a%2Fb")).toBeNull();
    expect(parseInvite(buildInvite({ ...invite, fullName: "no-slash" }))).toBeNull();
    expect(parseInvite(buildInvite({ ...invite, fullName: "a/b/c" }))).toBeNull();
    expect(parseInvite(buildInvite({ ...invite, fullName: "<script>/x" }))).toBeNull();
    expect(parseInvite("not a link")).toBeNull();
    expect(parseInvite(`${buildInvite(invite)}&pad=${"x".repeat(3000)}`)).toBeNull();
  });
});
