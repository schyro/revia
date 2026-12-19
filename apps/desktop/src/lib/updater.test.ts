import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
const check = vi.fn();

vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<object>()), isTauri: () => true }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: async () => void calls.push("relaunch") }));
vi.mock("./taskbar", () => ({ startTaskbarProgress: () => ({ update: () => {}, done: () => {} }) }));
vi.mock("./persistence/attach", () => ({
  flushLocal: async () => {
    calls.push("flush");
    return true;
  },
}));

function release(version: string) {
  return {
    version,
    download: vi.fn(async () => void calls.push(`download ${version}`)),
    install: vi.fn(async (options: { restartAfterInstall: boolean }) => void calls.push(`install ${version} restart=${options.restartAfterInstall}`)),
    close: vi.fn(async () => void calls.push(`close ${version}`)),
  };
}

async function load(auto: boolean) {
  const updater = await import("./updater");
  updater.useUpdater.setState({ auto });
  return { ...updater, phase: () => updater.useUpdater.getState().update?.phase };
}

describe("updater", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("DEV", false);
    calls.length = 0;
  });

  it("downloads in the background and installs on quit without a restart", async () => {
    check.mockResolvedValue(release("2.0.0"));
    const u = await load(true);
    expect(await u.checkForUpdate()).toBe(true);
    await vi.waitFor(() => expect(u.phase()).toBe("ready"));
    await u.installOnQuit();
    expect(calls).toEqual(["download 2.0.0", "install 2.0.0 restart=false"]);
  });

  it("downloads and installs nothing by itself when automatic updates are off", async () => {
    check.mockResolvedValue(release("2.0.0"));
    const u = await load(false);
    await u.checkForUpdate();
    await u.installOnQuit();
    expect(u.phase()).toBe("available");
    expect(calls).toEqual([]);
    await u.installAndRestart();
    expect(calls).toEqual(["download 2.0.0", "flush", "install 2.0.0 restart=true", "relaunch"]);
  });

  it("does not install on quit once automatic updates are turned off", async () => {
    check.mockResolvedValue(release("2.0.0"));
    const u = await load(true);
    await u.checkForUpdate();
    await vi.waitFor(() => expect(u.phase()).toBe("ready"));
    u.setAutoUpdate(false);
    await u.installOnQuit();
    expect(calls).toEqual(["download 2.0.0"]);
  });

  it("keeps a downloaded version on later checks and replaces it with a newer one", async () => {
    check.mockResolvedValueOnce(release("2.0.0")).mockResolvedValueOnce(release("2.0.0")).mockResolvedValueOnce(release("2.1.0"));
    const u = await load(true);
    await u.checkForUpdate();
    await vi.waitFor(() => expect(u.phase()).toBe("ready"));
    await u.checkForUpdate();
    expect(u.phase()).toBe("ready");
    await u.checkForUpdate();
    await vi.waitFor(() => expect(u.phase()).toBe("ready"));
    expect(u.useUpdater.getState().update?.version).toBe("2.1.0");
    expect(calls).toEqual(["download 2.0.0", "close 2.0.0", "close 2.0.0", "download 2.1.0"]);
  });

  it("can try again after a failed download", async () => {
    const update = release("2.0.0");
    update.download.mockRejectedValueOnce(new Error("offline"));
    check.mockResolvedValue(update);
    const u = await load(false);
    await u.checkForUpdate();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await u.installAndRestart();
    expect(u.useUpdater.getState().update).toMatchObject({ phase: "available", failed: true });
    await u.installAndRestart();
    expect(calls).toEqual(["download 2.0.0", "flush", "install 2.0.0 restart=true", "relaunch"]);
  });
});
