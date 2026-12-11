import { describe, expect, it } from "vitest";
import { authorizeConnection, devTicket, parseRoomPath, roomRepoId, signTicket, verifyTicket } from "./auth";

const secret = "test-secret";
const now = 1_000_000;
const key = (value?: string) => async () => value;
const payload = { repoId: 42, userId: 7, login: "octocat", exp: now + 60_000 };

describe("tickets", () => {
  it("round-trips", async () => {
    const ticket = await signTicket(secret, payload);
    expect(await verifyTicket(secret, ticket, now)).toEqual(payload);
  });

  it("rejects a tampered payload", async () => {
    const ticket = await signTicket(secret, payload);
    const forged = btoa(JSON.stringify({ ...payload, repoId: 43 })).replace(/=+$/, "");
    expect(await verifyTicket(secret, `${forged}.${ticket.split(".")[1]}`, now)).toBeNull();
  });

  it("rejects a wrong secret", async () => {
    const ticket = await signTicket(secret, payload);
    expect(await verifyTicket("other", ticket, now)).toBeNull();
  });

  it("rejects an expired ticket", async () => {
    const ticket = await signTicket(secret, payload);
    expect(await verifyTicket(secret, ticket, payload.exp)).toBeNull();
    expect(await verifyTicket(secret, ticket, payload.exp + 1)).toBeNull();
  });

  it("rejects malformed tickets", async () => {
    for (const bad of ["", "abc", "a.b.c", ".", "a.", ".b", "!!.??", "e30.e30"]) {
      expect(await verifyTicket(secret, bad, now)).toBeNull();
    }
  });
});

describe("parseRoomPath", () => {
  it("parses and decodes", () => {
    expect(parseRoomPath("/parties/doc-room/1~page%3Aabc")).toEqual({ party: "doc-room", room: "1~page:abc" });
  });
  it("rejects other shapes", () => {
    expect(parseRoomPath("/parties/doc-room")).toBeNull();
    expect(parseRoomPath("/other/doc-room/x")).toBeNull();
    expect(parseRoomPath("/parties/doc-room/%E0%A4%A")).toBeNull();
  });
});

describe("roomRepoId", () => {
  it("extracts positive integer prefixes", () => {
    expect(roomRepoId("123~page:x")).toBe(123);
    expect(roomRepoId("1~workspace:1")).toBe(1);
  });
  it("rejects bad prefixes", () => {
    for (const bad of ["page:x", "0~x", "-1~x", "01~x", "abc~x", "1.5~x", "~x", "12", "99999999999999999999~x"]) {
      expect(roomRepoId(bad)).toBeNull();
    }
  });
});

describe("authorizeConnection", () => {
  const room = { party: "doc-room", room: "42~page:a" };

  it("accepts a valid ticket for the room's repo", async () => {
    const ticket = await signTicket(secret, payload);
    const result = await authorizeConnection({ getTicketKey: key(secret) }, room, ticket, now);
    expect(result).toEqual({ ok: true, payload });
  });

  it("scopes presence to the repo's single presence room", async () => {
    const env = { getTicketKey: key(secret) };
    const ticket = await signTicket(secret, payload);
    const presence = (room: string) => authorizeConnection(env, { party: "presence-room", room }, ticket, now);
    expect(await presence("42~presence")).toEqual({ ok: true, payload });
    expect(await presence("43~presence")).toEqual({ ok: false, error: "wrong_repo" });
    expect(await presence("42~page:a")).toEqual({ ok: false, error: "bad_room" });
  });

  it("rejects missing, invalid, expired, and cross-repo tickets", async () => {
    const env = { getTicketKey: key(secret) };
    const ticket = await signTicket(secret, payload);
    expect(await authorizeConnection(env, room, null, now)).toEqual({ ok: false, error: "missing_ticket" });
    expect(await authorizeConnection(env, room, "garbage", now)).toEqual({ ok: false, error: "invalid_ticket" });
    expect(await authorizeConnection(env, room, ticket, payload.exp + 1)).toEqual({ ok: false, error: "invalid_ticket" });
    expect(await authorizeConnection(env, { ...room, room: "43~page:a" }, ticket, now)).toEqual({ ok: false, error: "wrong_repo" });
  });

  it("rejects other parties and unscoped rooms", async () => {
    const env = { getTicketKey: key(secret), DEV_AUTH_BYPASS: "true" };
    expect(await authorizeConnection(env, { party: "backup-registry", room: "42~x" }, devTicket(42))).toEqual({
      ok: false,
      error: "wrong_party",
    });
    expect(await authorizeConnection(env, { party: "doc-room", room: "page:a" }, devTicket(42))).toEqual({
      ok: false,
      error: "bad_room",
    });
  });

  it("fails closed without a key", async () => {
    expect(await authorizeConnection({ getTicketKey: key() }, room, "x.y", now)).toEqual({ ok: false, error: "server_misconfigured" });
    const failing = async () => {
      throw new Error("unavailable");
    };
    expect(await authorizeConnection({ getTicketKey: failing }, room, "x.y", now)).toEqual({ ok: false, error: "server_misconfigured" });
  });

  it("does not resolve the key for dev tickets", async () => {
    let calls = 0;
    const counting = async () => {
      calls += 1;
      return secret;
    };
    await authorizeConnection({ getTicketKey: counting, DEV_AUTH_BYPASS: "true" }, room, devTicket(42), now);
    expect(calls).toBe(0);
  });

  it("accepts dev tickets only with the bypass on", async () => {
    expect(devTicket(42)).toBe("dev:42");
    const on = await authorizeConnection({ DEV_AUTH_BYPASS: "true", getTicketKey: key(secret) }, room, devTicket(42), now);
    expect(on).toEqual({ ok: true, payload: { repoId: 42, userId: 0, login: "dev", exp: Infinity } });
    for (const env of [{}, { DEV_AUTH_BYPASS: "false" }, { DEV_AUTH_BYPASS: "1" }, { DEV_AUTH_BYPASS: "TRUE" }]) {
      expect(await authorizeConnection({ getTicketKey: key(secret), ...env }, room, devTicket(42), now)).toEqual({
        ok: false,
        error: "invalid_ticket",
      });
    }
  });

  it("checks the repo on dev tickets too", async () => {
    const env = { getTicketKey: key(), DEV_AUTH_BYPASS: "true" };
    expect(await authorizeConnection(env, room, devTicket(2), now)).toEqual({ ok: false, error: "wrong_repo" });
    expect(await authorizeConnection(env, room, "dev:abc", now)).toEqual({ ok: false, error: "invalid_ticket" });
  });
});
