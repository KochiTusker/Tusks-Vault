#!/usr/bin/env node
// Run Vault in a container on your own computer exactly as it runs on the
// desktop: bound to loopback, with every host-only action available to you.
//
// The problem it solves. Inside a container, a request from your browser does
// not arrive from 127.0.0.1. It arrives from the container network's gateway.
// Vault accepts the actions that run a program or choose a folder (personas,
// the Obsidian and lore-folder pickers, pairing approval, logs, diagnostics,
// the updater) only from loopback, so in a plain container they all refuse.
//
// What it does. Vault starts as on the desktop, HOST=127.0.0.1, inside the
// container. This script listens on the container's published port and
// passes every connection through to that loopback address, byte for byte.
// Vault then sees loopback peers, a loopback Host header and a loopback
// Origin, and every guard runs unchanged: the DNS-rebinding check, the
// cross-origin write check and loopbackOnly() itself.
//
// The condition that makes this safe, and the only one: the published port
// must be reachable from your own computer alone. compose.yaml publishes it on
// 127.0.0.1, so it is, and scripts/docker.test.mjs fails if that changes. Run
// it behind a port that other machines can reach (0.0.0.0, a cloud front
// door) and every request from anywhere counts as "this machine". That is why
// it is not the image's default command: a cloud deployment runs the image
// as built, where Vault listens directly and the host-only actions refuse.
//
//   node scripts/container-loopback.mjs     (compose.yaml's command)
//
// It starts the server as its own child and exits with it, so the container
// stops when Vault stops, and passes SIGTERM / SIGINT through for a clean
// shutdown.

import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LISTEN_PORT = Number(process.env.TUSKS_VAULT_RELAY_PORT || 8080);
const VAULT_PORT = Number(process.env.PORT || 3000);

if (process.env.HOST && process.env.HOST !== "127.0.0.1") {
  // Vault must be listening on loopback only, or the relay is pointless and
  // the port it guards is open anyway.
  console.error(`[container-loopback] refusing: HOST must be 127.0.0.1, not ${process.env.HOST}`);
  process.exit(1);
}

const server = spawn(
  process.execPath,
  [path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs"), "server.ts"],
  { cwd: ROOT, stdio: "inherit", env: { ...process.env, HOST: "127.0.0.1", PORT: String(VAULT_PORT) } },
);

const relay = net.createServer((client) => {
  const upstream = net.connect(VAULT_PORT, "127.0.0.1");
  client.pipe(upstream).pipe(client);
  const close = () => {
    client.destroy();
    upstream.destroy();
  };
  client.on("error", close);
  upstream.on("error", close);
});
relay.listen(LISTEN_PORT, "0.0.0.0", () => {
  console.log(`[container-loopback] port ${LISTEN_PORT} -> 127.0.0.1:${VAULT_PORT}`);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => server.kill(signal));
}
server.on("exit", (code, signal) => {
  relay.close();
  process.exit(code ?? (signal ? 1 : 0));
});
