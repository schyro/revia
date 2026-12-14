import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { version } from "../../../src-tauri/tauri.conf.json";
import { handleMessage, type ServerInfo } from "./protocol";
import { mcpTools } from "./tools";

const info: ServerInfo = {
  name: "revia",
  version,
  instructions:
    "Revia is a notes app with nested pages and databases (boards and tables). Tools act on the teamspace open in the app. " +
    "Tasks are database rows (with properties such as Status) and checklist items inside pages.",
};

/**
 * Answers MCP requests the Rust listener forwards (ADR 0015). Always installed in the
 * desktop app; Rust only forwards requests while the server is turned on in Settings.
 */
export function installMcpServer(): void {
  if (!isTauri()) return;
  void listen<{ id: number; body: string }>("mcp-request", async ({ payload }) => {
    let body: string;
    try {
      const { allowWrites, allowRemoval } = await invoke<{ allowWrites: boolean; allowRemoval: boolean }>("mcp_status");
      body = await handleMessage(payload.body, mcpTools({ allowWrites, allowRemoval }), info);
    } catch (error) {
      console.error("MCP request failed", error);
      body = JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "Internal error" } });
    }
    await invoke("mcp_respond", { id: payload.id, body });
  })
    .then(() => invoke("mcp_frontend_ready"))
    .catch((error: unknown) => console.error("Could not start the MCP handler", error));
}
