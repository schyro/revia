// Integration smoke test. Needs `wrangler dev` running on :8787 with DEV_AUTH_BYPASS=true (.dev.vars).
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import YProvider from "y-partyserver/provider";
import * as Y from "yjs";

const HOST = process.env.RELAY_HOST ?? "localhost:8787";
const room = `1~page:smoke-${Date.now()}`;
const providers = [];
const presenceSockets = [];

function connect(roomName, params) {
  const doc = new Y.Doc();
  const provider = new YProvider(HOST, roomName, doc, { party: "doc-room", params, maxBackoffTime: 500 });
  providers.push(provider);
  return { doc, provider };
}

function once(provider, event, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), ms);
    const handler = (...args) => {
      clearTimeout(timer);
      provider.off(event, handler);
      resolve(args);
    };
    provider.on(event, handler);
  });
}

/** Expects the handshake to be refused: a close before the provider ever reports connected. */
async function expectRejected(label, roomName, params) {
  const { provider } = connect(roomName, params);
  let connected = false;
  provider.on("status", ({ status }) => {
    if (status === "connected") connected = true;
  });
  await once(provider, "connection-close", 5000);
  provider.shouldConnect = false;
  provider.destroy();
  if (connected) throw new Error(`${label}: connection was accepted`);
  console.log(`ok: ${label} rejected`);
}

function openPresence(repo, id) {
  const params = new URLSearchParams({ ticket: `dev:${repo}`, "dev-id": String(id), "dev-login": `dev-${id}` });
  const socket = new WebSocket(`ws://${HOST}/parties/presence-room/${repo}~presence?${params}`);
  presenceSockets.push(socket);
  let roster = [];
  let snapshots = 0;
  socket.addEventListener("message", ({ data }) => {
    roster = JSON.parse(data);
    snapshots++;
  });
  return {
    socket,
    count: (memberId) => roster.filter((member) => member.id === memberId).length,
    cardsOf: (memberId) => roster.find((member) => member.id === memberId)?.cardIds,
    snapshots: () => snapshots,
  };
}

async function waitFor(check, label) {
  const deadline = Date.now() + 5000;
  while (!check() && Date.now() < deadline) await delay(25);
  assert.ok(check(), label);
}

async function checkPresence() {
  const repo = Date.now();
  const a = openPresence(repo, 11);
  await waitFor(() => a.count(11) === 1, "A receives the initial roster");
  a.socket.send("ping");
  await waitFor(() => a.snapshots() >= 2, "A receives a roster in response to a heartbeat");
  a.socket.send(JSON.stringify({ cardId: "card-a" }));
  await waitFor(() => a.cardsOf(11)?.includes("card-a"), "A's open card is reported");

  // Allow the Durable Object to hibernate with A still connected.
  await delay(13_000);
  const b = openPresence(repo, 12);
  await waitFor(() => b.count(11) === 1, "late joiner sees A's presence after hibernation");
  assert.deepEqual(b.cardsOf(11), ["card-a"], "the open card also survives hibernation");
  await waitFor(() => a.count(12) === 1, "A sees B join the teamspace");

  let before = b.snapshots();
  const otherWindow = openPresence(repo, 11);
  await waitFor(() => otherWindow.count(12) === 1 && b.snapshots() > before, "second window receives roster");
  assert.equal(b.count(11), 1, "both windows represent one member");
  otherWindow.socket.send(JSON.stringify({ cardId: "card-b" }));
  await waitFor(() => b.cardsOf(11)?.includes("card-b"), "the roster includes the second window's card");
  assert.deepEqual([...b.cardsOf(11)].sort(), ["card-a", "card-b"]);
  a.socket.send(JSON.stringify({ cardId: null }));
  await waitFor(() => b.cardsOf(11)?.join() === "card-b", "closing a card clears only that window's card");
  before = b.snapshots();
  a.socket.close();
  await waitFor(() => b.snapshots() > before, "closing one window updates the roster");
  assert.equal(b.count(11), 1, "closing one window preserves the other");
  otherWindow.socket.close();
  await waitFor(() => b.count(11) === 0, "closing the last window removes A");

  const isolated = openPresence(repo + 1, 13);
  await waitFor(() => isolated.count(13) === 1, "other teamspace receives its own roster");
  assert.equal(isolated.count(12), 0);
  assert.equal(b.count(13), 0);
  console.log("ok: presence survives hibernation, tracks open cards across windows, and is isolated per teamspace");
}

async function main() {
  const a = connect(room, { ticket: "dev:1" });
  const b = connect(room, { ticket: "dev:1" });
  await Promise.all([once(a.provider, "synced", 5000), once(b.provider, "synced", 5000)]);

  const received = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("B did not receive A's text within 5 s")), 5000);
    b.doc.getText("t").observe(() => {
      if (b.doc.getText("t").toString() === "hello") {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  a.doc.getText("t").insert(0, "hello");
  await received;
  console.log("ok: A -> B sync");

  await expectRejected("ticket for another repo (dev:2)", room, { ticket: "dev:2" });
  await expectRejected("no ticket", room, {});
  await expectRejected("room without repo prefix", "page:no-prefix", { ticket: "dev:1" });
  await checkPresence();
}

try {
  await main();
  console.log("smoke passed");
} catch (error) {
  console.error("smoke failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  for (const socket of presenceSockets) socket.close();
  for (const p of providers) {
    p.shouldConnect = false;
    p.destroy();
  }
  setTimeout(() => process.exit(process.exitCode ?? 0), 100);
}
