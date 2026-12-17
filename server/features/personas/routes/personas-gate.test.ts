import { afterAll, describe, expect, it } from "vitest";
import express from "express";
import http from "http";
import type { AddressInfo } from "net";

// Which persona routes a visitor on the local network may use.
//
// Under the documented HOST=0.0.0.0 option the dashboard is reachable from
// other devices. Authoring and editing a persona writes the bot's base system
// prompt, and deleting one destroys work the GM wrote, so those stay on the
// machine running Vault. Reading, cloning a shipped preset, and switching
// between personas that already exist stay open on purpose.

const { personasRouter } = await import("./personas");

const LAN_PEER = "192.168.1.50";
let peer = LAN_PEER;
function fakePeer(req: express.Request, _res: express.Response, next: express.NextFunction) {
  // remoteAddress is a getter on the real socket; shadow it per request.
  Object.defineProperty(req.socket, "remoteAddress", { value: peer, configurable: true });
  next();
}

const app = express();
app.use(fakePeer);
app.use(personasRouter);
const server = http.createServer(app);
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", () => resolve()));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

afterAll(() => {
  server.close();
});

async function call(method: string, url: string, body?: unknown): Promise<number> {
  const res = await fetch(base + url, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  await res.text();
  return res.status;
}

describe("persona routes from another device on the network", () => {
  it("refuses deleting a persona", async () => {
    peer = LAN_PEER;
    expect(await call("DELETE", "/api/personas/user-persona-1")).toBe(403);
  });

  it("refuses authoring and editing, as before", async () => {
    peer = LAN_PEER;
    expect(await call("POST", "/api/personas", { name: "Persona-Omega", prompt: "p" })).toBe(403);
    expect(await call("PATCH", "/api/personas/user-persona-1", { prompt: "p" })).toBe(403);
  });

  it("still allows reading, cloning a preset and switching", async () => {
    peer = LAN_PEER;
    expect(await call("GET", "/api/personas")).toBe(200);
    expect(await call("POST", "/api/personas/clone/no-such-preset")).toBe(404);
    expect(await call("PATCH", "/api/personas/active", { id: "chronicler" })).toBe(200);
  });
});

describe("persona routes from the machine running Vault", () => {
  it("deletes as before", async () => {
    peer = "127.0.0.1";
    // Not found rather than refused: the gate let the request through.
    expect(await call("DELETE", "/api/personas/no-such-persona")).toBe(404);
  });
});
