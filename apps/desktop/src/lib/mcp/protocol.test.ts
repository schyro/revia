import { describe, expect, test } from "vitest";
import { failureAnswer, handleMessage, PROTOCOL_VERSIONS, ToolError, ToolImages, type Tool } from "./protocol";

const info = { name: "revia", version: "1.0.0" };
const tools: Tool[] = [
  {
    name: "echo",
    description: "Echoes its input.",
    inputSchema: { type: "object", properties: { text: { type: "string" } } },
    annotations: { readOnlyHint: true },
    run: async (args) => {
      if (args.text === "fail") throw new ToolError("Asked to fail.");
      if (args.text === "crash") throw new Error("boom");
      if (args.text === "image") return new ToolImages([{ data: "AAEC", mimeType: "image/png" }], { id: 1 });
      return { text: args.text };
    },
  },
];

async function call(message: unknown) {
  const body = await handleMessage(JSON.stringify(message), tools, info);
  return body ? JSON.parse(body) : null;
}

describe("MCP protocol", () => {
  test("initialize echoes a supported version and falls back to the newest", async () => {
    const known = await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } });
    expect(known.result.protocolVersion).toBe("2025-03-26");
    expect(known.result.capabilities.tools).toEqual({ listChanged: true });
    expect(known.result.serverInfo).toEqual(info);
    const unknown = await call({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } });
    expect(unknown.result.protocolVersion).toBe(PROTOCOL_VERSIONS[0]);
  });

  test("notifications get no answer", async () => {
    expect(await handleMessage(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }), tools, info)).toBe("");
  });

  test("lists and calls tools", async () => {
    const list = await call({ jsonrpc: "2.0", id: 3, method: "tools/list" });
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(["echo"]);
    const result = await call({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "echo", arguments: { text: "hi" } } });
    expect(result.result).toEqual({ content: [{ type: "text", text: '{"text":"hi"}' }], isError: false });
  });

  test("an image result carries its bytes next to the text", async () => {
    const shown = await call({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "echo", arguments: { text: "image" } } });
    expect(shown.result).toEqual({
      content: [{ type: "text", text: '{"id":1}' }, { type: "image", data: "AAEC", mimeType: "image/png" }],
      isError: false,
    });
  });

  test("failures inside a tool are results, bad requests protocol errors", async () => {
    const failed = await call({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "echo", arguments: { text: "fail" } } });
    expect(failed.result).toEqual({ content: [{ type: "text", text: "Asked to fail." }], isError: true });
    const crashed = await call({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "echo", arguments: { text: "crash" } } });
    expect(crashed.result).toEqual({ content: [{ type: "text", text: "echo failed: boom" }], isError: true });
    const missing = await call({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "nope" } });
    expect(missing.error.code).toBe(-32602);
    const method = await call({ jsonrpc: "2.0", id: 8, method: "resources/list" });
    expect(method.error.code).toBe(-32601);
  });

  test("turned-off tools are not listed but say why they do not work", async () => {
    const off = [{ ...tools[0]!, disabled: "Turned off." }];
    const ask = async (message: object) => JSON.parse(await handleMessage(JSON.stringify({ jsonrpc: "2.0", id: 1, ...message }), off, info));
    expect((await ask({ method: "tools/list" })).result.tools).toEqual([]);
    const called = await ask({ method: "tools/call", params: { name: "echo", arguments: {} } });
    expect(called.result).toEqual({ content: [{ type: "text", text: "Turned off." }], isError: true });
  });

  test("a request that could not be handled is answered under its own id", () => {
    const call = { jsonrpc: "2.0", id: 5, method: "tools/call" };
    expect(JSON.parse(failureAnswer(JSON.stringify(call), "down"))).toMatchObject({ id: 5, result: { isError: true } });
    expect(JSON.parse(failureAnswer(JSON.stringify([call, { method: "note" }]), "down"))).toHaveLength(1);
    expect(JSON.parse(failureAnswer('{"id":"a","method":"ping"}', "down"))).toMatchObject({ id: "a", error: { message: "down" } });
    expect(failureAnswer('{"method":"note"}', "down")).toBe("");
  });

  test("parse errors and batches", async () => {
    expect(JSON.parse(await handleMessage("{", tools, info)).error.code).toBe(-32700);
    const batch = await call([
      { jsonrpc: "2.0", id: 9, method: "ping" },
      { jsonrpc: "2.0", method: "notifications/initialized" },
    ]);
    expect(batch).toEqual([{ jsonrpc: "2.0", id: 9, result: {} }]);
  });
});
