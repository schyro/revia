// Run only against a disposable local Wrangler instance with DEV_AUTH_BYPASS=true.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import YProvider from "y-partyserver/provider";
import * as Y from "yjs";

const host = "127.0.0.1:" + Number(process.env.RELAY_PORT ?? 8787);
const repo = Date.now();
function request(key, method = "GET", body, headers, id = repo) {
  return fetch(`http://${host}/assets/${repo}/${key}`, {
    method, body, headers: { Authorization: "Bearer dev:" + id, "Content-Type": "image/png", ...headers },
  });
}
const usage = async () => (await request("usage")).json();
const limit = (mb) => request("usage", "PUT", undefined, { "X-Image-Limit-MB": String(mb) });
const hash = (data) => createHash("sha256").update(data).digest("hex");
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");
const files = [0, 1].map((n) => Buffer.concat([png, Buffer.alloc(1_100_000, n)]));
const before = await usage();
assert.equal(before.editable, true);
assert.equal((await request("usage", "GET", undefined, {}, repo + 1)).status, 403);
assert.equal((await request("usage", "GET", undefined, { Authorization: "" })).status, 401);
assert.equal((await limit(4501)).status, 400);
assert.equal((await request(hash(png), "PUT", "not a PNG")).status, 415);
assert.equal((await request(hash(files[0]), "PUT", png)).status, 422);
assert.equal((await request(hash(png), "PUT", Buffer.alloc(2_000_001))).status, 413);
try {
  await limit(Math.ceil((before.used + files[0].length) / 1e6));
  const responses = await Promise.all(files.map((file) => request(hash(file), "PUT", file)));
  assert.deepEqual(responses.map((r) => r.status).sort(), [201, 507]);
  const file = files[responses.findIndex((r) => r.ok)];
  const key = hash(file);
  assert.equal((await request(key, "GET", undefined, {}, repo + 1)).status, 403);
  await limit(0);
  assert.equal((await request(key, "PUT", file)).status, 204);
  assert.equal((await request(hash(png), "PUT", png)).status, 507);
  assert.deepEqual(Buffer.from(await (await request(key)).arrayBuffer()), file);
  const after = await usage();
  assert.deepEqual(after.images, { count: 1, bytes: file.length });
  assert.equal(after.used, before.used + file.length);
  const doc = new Y.Doc();
  const provider = new YProvider(host, repo + "~page:smoke", doc, { party: "doc-room", protocol: "ws", params: { ticket: "dev:" + repo } });
  try {
    const node = new Y.XmlElement("image");
    doc.getXmlFragment("content").push([node]);
    node.setAttribute("url", "revia-asset:" + key);
    for (let i = 0; i < 25 && !(await usage()).documents.pages; i++) await delay(300);
    assert.equal((await usage()).documents.pages, Y.encodeStateAsUpdate(doc).length);
  } finally {
    provider.destroy();
    doc.destroy();
  }
  console.log("ok: authorization, validation, quota races, deduplication, chunk reads and document usage");
} finally {
  await limit(before.limit / 1e6);
}
