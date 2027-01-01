/**
 * The MCP server's JSON-RPC layer (ADR 0015): initialize, ping, tools/list and
 * tools/call over whatever transport hands it a message body. Pure: no Tauri, no DOM.
 */

import { checkArgs, ToolError, type JsonSchema } from "./args";

export { ToolError, type JsonSchema };

/** Newest first. A client asking for another version gets the newest. Keep in step with `mcp.rs`. */
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;

export type ToolAnnotations = {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
};

/** A tool result with images: agents get them as image content after `info` as text. */
export class ToolImages {
  constructor(
    /** `data` is Base64, without a `data:` prefix. */
    readonly images: readonly { data: string; mimeType: string }[],
    readonly info: Record<string, unknown>,
  ) {}
}

export type Tool = {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  annotations: ToolAnnotations;
  /** Set when the settings turn this tool off: it is not listed, and calling it answers this. */
  disabled?: string;
  /** Gets arguments that fit `inputSchema`. Returns the result as JSON-serializable data, or `ToolImages`. Throw `ToolError` for a failure the agent should see. */
  run: (args: Record<string, unknown>) => Promise<unknown>;
};

export type ServerInfo = { name: string; version: string; instructions?: string };

type JsonRpcId = string | number | null;
type Message = { jsonrpc?: unknown; id?: JsonRpcId; method?: unknown; params?: unknown };

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

function error(id: JsonRpcId, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function result(id: JsonRpcId, value: unknown) {
  return { jsonrpc: "2.0", id, result: value };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function callTool(tools: readonly Tool[], params: unknown) {
  if (!isObject(params) || typeof params.name !== "string") throw new ParamsError("tools/call needs a tool name.");
  const tool = tools.find((t) => t.name === params.name);
  if (!tool) throw new ParamsError(`Unknown tool: ${params.name}`);
  const args = params.arguments === undefined ? {} : params.arguments;
  if (!isObject(args)) throw new ParamsError("Tool arguments must be an object.");
  try {
    if (tool.disabled) throw new ToolError(tool.disabled);
    const value = await tool.run(checkArgs(tool.name, tool.inputSchema, args));
    const text = { type: "text", text: JSON.stringify(value instanceof ToolImages ? value.info : value) };
    const images = value instanceof ToolImages ? value.images.map(({ data, mimeType }) => ({ type: "image", data, mimeType })) : [];
    return { content: [text, ...images], isError: false };
  } catch (e) {
    // Agents read tool results; many clients show a protocol error as a broken server.
    if (e instanceof ToolError) return toolFailure(e.message);
    console.error(`MCP tool ${tool.name} failed`, e);
    return toolFailure(`${tool.name} failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function toolFailure(message: string) {
  return { content: [{ type: "text", text: message }], isError: true };
}

/** The answer to a message that could not be handled at all, with the ids its sender waits for. */
export function failureAnswer(body: string, message: string): string {
  const one = (request: unknown) => {
    if (!isObject(request) || request.id === undefined) return null;
    const id = request.id as JsonRpcId;
    return request.method === "tools/call" ? result(id, toolFailure(message)) : error(id, INTERNAL_ERROR, message);
  };
  try {
    const parsed: unknown = JSON.parse(body);
    const answers = (Array.isArray(parsed) ? parsed : [parsed]).map(one).filter((a) => a !== null);
    if (answers.length === 0) return "";
    return JSON.stringify(Array.isArray(parsed) ? answers : answers[0]);
  } catch {
    return JSON.stringify(error(null, PARSE_ERROR, "Parse error"));
  }
}

class ParamsError extends Error {}

async function handleOne(message: unknown, tools: readonly Tool[], info: ServerInfo): Promise<object | null> {
  if (!isObject(message)) return error(null, INVALID_REQUEST, "Invalid request");
  const msg = message as Message;
  const id = msg.id ?? null;
  const isRequest = "id" in msg && msg.id !== undefined;
  // A notification, or a response to something we never asked: nothing to answer.
  if (typeof msg.method !== "string") return isRequest ? error(id, INVALID_REQUEST, "Invalid request") : null;
  if (!isRequest) return null;
  try {
    switch (msg.method) {
      case "initialize": {
        const requested = isObject(msg.params) ? msg.params.protocolVersion : undefined;
        const protocolVersion = PROTOCOL_VERSIONS.find((v) => v === requested) ?? PROTOCOL_VERSIONS[0];
        return result(id, {
          protocolVersion,
          // Rust pushes notifications/tools/list_changed over the GET /mcp stream when the
          // tool set changes (Settings > AI agents).
          capabilities: { tools: { listChanged: true } },
          serverInfo: { name: info.name, version: info.version },
          ...(info.instructions ? { instructions: info.instructions } : {}),
        });
      }
      case "ping":
        return result(id, {});
      case "tools/list":
        return result(id, {
          tools: tools.filter((tool) => !tool.disabled).map(({ name, description, inputSchema, annotations }) => ({
            name,
            ...(annotations.title ? { title: annotations.title } : {}),
            description,
            inputSchema,
            annotations,
          })),
        });
      case "tools/call":
        return result(id, await callTool(tools, msg.params));
      default:
        return error(id, METHOD_NOT_FOUND, `Method not found: ${msg.method}`);
    }
  } catch (e) {
    if (e instanceof ParamsError) return error(id, INVALID_PARAMS, e.message);
    return error(id, INTERNAL_ERROR, e instanceof Error ? e.message : String(e));
  }
}

/**
 * Handles one HTTP request body (a message or a batch). Returns the response body, or
 * an empty string when nothing needs an answer (notifications only).
 */
export async function handleMessage(body: string, tools: readonly Tool[], info: ServerInfo): Promise<string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return JSON.stringify(error(null, PARSE_ERROR, "Parse error"));
  }
  if (Array.isArray(parsed)) {
    const answers = (await Promise.all(parsed.map((m) => handleOne(m, tools, info)))).filter((a) => a !== null);
    return answers.length ? JSON.stringify(answers) : "";
  }
  const answer = await handleOne(parsed, tools, info);
  return answer ? JSON.stringify(answer) : "";
}
