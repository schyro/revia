import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { version } from "../../../src-tauri/tauri.conf.json";
import { failureAnswer, handleMessage, type ServerInfo } from "./protocol";
import { mcpTools } from "./tools";

const info: ServerInfo = {
  name: "revia",
  version,
  instructions:
    "Revia is a notes app with nested pages and databases (boards and tables). Tools act on the teamspace open in the app. " +
    "Tasks are database rows (with properties such as Status) and checklist items inside pages. " +
    "Find things with search_pages, list_pages or list_databases; read with get_page and query_rows, and see the images on a page with get_image. " +
    "A row is also a page: its text is read and edited with the page tools. " +
    "Add text with insert_content, fix a passage with replace_text, and rework a page with get_page (includeBlocks) and edit_page, which makes several edits at once. undo_edit takes back your last edit. " +
    "Use create_rows and update_rows for several rows at once. Give the user the url of what you made.",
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
      body = failureAnswer(payload.body, `Revia could not handle the request: ${String(error)}`);
    }
    await invoke("mcp_respond", { id: payload.id, body });
  })
    .then(() => invoke("mcp_frontend_ready"))
    .catch((error: unknown) => console.error("Could not start the MCP handler", error));
}
