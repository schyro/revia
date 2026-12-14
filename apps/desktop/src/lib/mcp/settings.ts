import { invoke } from "@tauri-apps/api/core";

/** State of the built-in MCP server, as reported by the Rust side. */
export interface McpStatus {
  enabled: boolean;
  port: number;
  token: string;
  allowWrites: boolean;
  /** With `allowWrites`: agents may also archive, trash and restore. */
  allowRemoval: boolean;
  running: boolean;
  error: string | null;
  /** Path of the app executable, used by command (stdio) clients as `<executable> --mcp`. */
  executable: string | null;
}

export type McpPatch = Partial<Pick<McpStatus, "enabled" | "port" | "token" | "allowWrites" | "allowRemoval">>;

export function mcpStatus(): Promise<McpStatus> {
  return invoke<McpStatus>("mcp_status");
}

/** Saves the given fields and returns the new status. Rejects with a message string. */
export function updateMcp(patch: McpPatch): Promise<McpStatus> {
  return invoke<McpStatus>("mcp_update", { ...patch });
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** A random 40-character alphanumeric token (rejection sampling, so no modulo bias). */
export function newMcpToken(length = 40): string {
  // Largest multiple of the alphabet size that fits a byte.
  const limit = 256 - (256 % ALPHABET.length);
  let token = "";
  while (token.length < length) {
    const bytes = crypto.getRandomValues(new Uint8Array(length * 2));
    for (const byte of bytes) {
      if (byte < limit && token.length < length) token += ALPHABET[byte % ALPHABET.length];
    }
  }
  return token;
}
