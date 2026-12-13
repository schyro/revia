// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from "vitest";
import { relayCheck, type RelayConfig } from "./auth-api";
import { checkRelay, supportsImages, useSession } from "./session";

vi.mock("./auth-api", () => ({ relayCheck: vi.fn() }));

const saved = { url: "https://relay.test", clientId: "test", appSlug: "demo" };
const current = { ...saved, relayVersion: "0.2.0", features: { imageStorage: true } };
const legacy = { ...saved, relayVersion: null, features: { imageStorage: false } };

beforeEach(() => {
  vi.resetAllMocks();
  useSession.getState().setRelay(saved);
});

test("a saved relay without metadata stays unknown until a successful check", async () => {
  expect(supportsImages(useSession.getState().relay)).toBeUndefined();
  vi.mocked(relayCheck).mockRejectedValueOnce(new Error("offline"));
  await checkRelay();
  expect(useSession.getState().relayStatus).toBe("unreachable");
  expect(supportsImages(useSession.getState().relay)).toBeUndefined();
});

test("rechecking a legacy relay unlocks an in-place upgrade without losing offline capability", async () => {
  vi.mocked(relayCheck).mockResolvedValueOnce(legacy).mockResolvedValueOnce(current).mockRejectedValueOnce(new Error("offline"));
  await checkRelay();
  expect(supportsImages(useSession.getState().relay)).toBe(false);
  await checkRelay();
  expect(supportsImages(useSession.getState().relay)).toBe(true);
  await checkRelay();
  expect(useSession.getState().relayStatus).toBe("unreachable");
  expect(supportsImages(useSession.getState().relay)).toBe(true);
});

test("only compatible versions advertising image support qualify", () => {
  for (const relayVersion of ["0.1.99", "0.2.0-rc", "garbage", null]) {
    expect(supportsImages({ ...current, relayVersion })).toBe(false);
  }
  for (const relayVersion of ["0.2.0", "0.10.0", "1.0.0", "2.0.0+build"]) {
    expect(supportsImages({ ...current, relayVersion })).toBe(true);
  }
  expect(supportsImages({ ...legacy, relayVersion: "1.0.0" })).toBe(false);
});

test("concurrent checks share a request and an old response cannot change the new relay", async () => {
  let finish!: (result: RelayConfig) => void;
  vi.mocked(relayCheck).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const first = checkRelay();
  await checkRelay();
  expect(relayCheck).toHaveBeenCalledTimes(1);
  const next = { ...saved, url: "https://other.test" };
  useSession.getState().setRelay(next);
  finish(current);
  await first;
  expect(useSession.getState().relay).toBe(next);
  expect(useSession.getState().relayStatus).toBe("idle");
});
