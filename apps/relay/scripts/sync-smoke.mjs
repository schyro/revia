// Integration smoke test. Needs `wrangler dev` running on :8787 with DEV_AUTH_BYPASS=true (.dev.vars).
import YProvider from "y-partyserver/provider";
import * as Y from "yjs";

const HOST = process.env.RELAY_HOST ?? "localhost:8787";
const room = `1~page:smoke-${Date.now()}`;
const providers = [];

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
}

try {
  await main();
  console.log("smoke passed");
} catch (error) {
  console.error("smoke failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  for (const p of providers) {
    p.shouldConnect = false;
    p.destroy();
  }
  setTimeout(() => process.exit(process.exitCode ?? 0), 100);
}
