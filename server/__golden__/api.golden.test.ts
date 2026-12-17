// Characterisation of the dashboard's HTTP surface, request by request.
//
// The route snapshot (surface.test.ts) pins WHICH routes exist; this pins
// what they ANSWER: status code and body for a fixed sequence of requests,
// against the real routers, in the test sandbox (vitest.setup.ts redirects
// the lore folder, config dir and settings file). Nothing leaves the
// machine: `fetch` is refused and the embedding model is faked.
//
// Bodies are normalised before comparison: the sandbox and repo paths, ISO
// timestamps, and generated ids become placeholders, because they differ per
// run and per machine and say nothing about behaviour.
//
// Deliberately not exercised (each spawns a process, writes outside the
// sandbox, or needs a live service): updates, diagnostics bundle, forge build,
// Claude Code, model probe, Discord verify and login, the vault map build,
// the Tusk's Tomes integration, and the MCP endpoint itself (pinned by
// server/features/mcp-bridge/services/server.test.ts and server/features/mcp-bridge/services/foundry-contract.test.ts).
//
//   Regenerate (only for an intended change, reviewed line by line):
//   UPDATE_GOLDEN=1 npx vitest run server/__golden__/api.golden.test.ts

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../platform/embeddings", async () => {
  const { fakeEmbed } = await import("./fake-embed");
  return {
    EMBEDDING_MODEL: "fake",
    EMBEDDING_DIM: 384,
    embed: async (text: string) => fakeEmbed(text),
    warmupEmbeddings: () => {},
  };
});

// Whether the `claude` CLI is on PATH is a fact about the machine running the
// tests, not about Vault. Pin it to "not installed" so the recording is the
// same on a laptop with Claude Code and on CI without it.
vi.mock("../features/providers/services/claude-code-cli", async orig => {
  const m = await orig<typeof import("../features/providers/services/claude-code-cli")>();
  return { ...m, claudeCodeInstalledSync: () => false };
});

// Whether this machine has a screen to open a folder window on is a fact
// about the machine, not about Vault. Pin it to "no" (a container's answer).
vi.mock("../platform/folder-dialog", async orig => {
  const m = await orig<typeof import("../platform/folder-dialog")>();
  return { ...m, canOpenFolderWindow: () => false };
});

import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import express from "express";
import { registerRoutes } from "../platform/routes";
import { REPO_ROOT, flatten, shapeOf } from "./surface-scan";
import { LORE_FILES } from "./fixtures";

vi.spyOn(console, "log").mockImplementation(() => {});
vi.spyOn(console, "warn").mockImplementation(() => {});
vi.spyOn(console, "error").mockImplementation(() => {});

const GOLDEN = path.join(REPO_ROOT, "server", "__golden__", "api.golden.json");
const SANDBOX = process.env.TUSKS_VAULT_TEST_SANDBOX!;
const LORE = process.env.TUSKS_VAULT_LORE_PATH!;

for (const [rel, body] of Object.entries(LORE_FILES)) {
  fs.mkdirSync(path.dirname(path.join(LORE, rel)), { recursive: true });
  fs.writeFileSync(path.join(LORE, rel), body, "utf8");
}

const realFetch = globalThis.fetch;
let base = "";
let server: http.Server;

beforeAll(async () => {
  const app = express();
  registerRoutes(app);
  server = http.createServer(app);
  await new Promise<void>(r => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // Only the test's own requests to the local server get through.
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    if (String(url).startsWith(base)) return realFetch(url, init);
    throw new Error("network disabled in golden");
  }) as typeof fetch;
});

afterAll(async () => {
  globalThis.fetch = realFetch;
  await new Promise<void>(r => server.close(() => r()));
});

const VERSION = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")).version as string;
const ISO = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/g;

function normalise(text: string): string {
  return text
    .split(SANDBOX).join("<SANDBOX>")
    .split(SANDBOX.replace(/\\/g, "\\\\")).join("<SANDBOX>")
    .split(REPO_ROOT).join("<REPO>")
    .split(REPO_ROOT.replace(/\\/g, "\\\\")).join("<REPO>")
    // A Windows path continues past the placeholder with escaped backslashes;
    // write it with forward slashes so the recording is the same on every OS.
    .replace(/<(SANDBOX|REPO)>((?:\\\\[^"\\]*)+)/g, (_m, root: string, rest: string) => `<${root}>${rest.replace(/\\\\/g, "/")}`)
    .replace(ISO, "<TIME>")
    .split(`"${VERSION}"`).join(`"<VERSION>"`);
}

/** Values that are per-run by nature (ids, clocks), replaced by key name. */
const VOLATILE_KEYS = new Set(["createdAt", "updatedAt", "timestamp", "uptimeMs", "uptime", "mtimeMs", "modifiedMs", "pid", "port"]);

function scrub(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) {
      // A generated id (a clock value or a random hex string), not a fixed
      // one such as a provider or preset id.
      const generatedId = k === "id" && typeof val === "string" && /^(?:\d{10,}|[0-9a-f-]{16,}|[A-Za-z0-9_-]{20,})$/.test(val);
      out[k] = (VOLATILE_KEYS.has(k) && val != null) || generatedId ? `<${k}>` : scrub(val);
    }
    return out;
  }
  return v;
}

type Req = [method: string, url: string, body?: unknown];

const REQUESTS: Req[] = [
  ["GET", "/api/status"],
  ["GET", "/api/settings"],
  ["POST", "/api/settings", { botName: "Token-Bot", includeReferences: false }],
  ["POST", "/api/settings", { ollamaBaseUrl: "http://example.invalid:11434" }],
  // The lore folder picked in the dashboard: only an existing absolute folder
  // is kept, and "" goes back to following Tusk's Tomes' choice.
  ["POST", "/api/settings", { loreFolderPath: "relative/folder" }],
  ["POST", "/api/settings", { loreFolderPath: LORE }],
  ["POST", "/api/settings", { loreFolderPath: "" }],
  ["GET", "/api/settings"],
  ["GET", "/api/providers"],
  ["GET", "/api/keys"],
  ["POST", "/api/keys", { provider: "anthropic", label: "x", tier: "paid", key: "sk-ant-placeholder" }],
  ["POST", "/api/keys", { provider: "gemini", label: "", tier: "paid", key: "" }],
  ["GET", "/api/knowledge"],
  ["DELETE", "/api/knowledge/..%2F..%2Fsettings.json"],
  ["DELETE", "/api/knowledge/not-there.md"],
  ["GET", "/api/clarifications"],
  ["POST", "/api/clarifications", { question: "Who rules Place-Delta?", answer: "PC-Gamma." }],
  ["POST", "/api/clarifications", { question: "" }],
  ["GET", "/api/clarifications"],
  ["GET", "/api/clarifications/retrieve?q=Who%20rules%20Place-Delta"],
  ["GET", "/api/lore-gaps"],
  ["POST", "/api/lore-gaps/resolve", {}],
  ["DELETE", "/api/lore-gaps/no-such-gap"],
  ["GET", "/api/personas"],
  ["POST", "/api/personas", { name: "Persona-Omega", prompt: "You are Persona-Omega." }],
  ["POST", "/api/personas", { name: "" }],
  ["PATCH", "/api/personas/active", { id: "no-such-persona" }],
  ["POST", "/api/personas/clone/no-such-preset"],
  ["GET", "/api/personas"],
  ["GET", "/api/discord"],
  ["GET", "/api/obsidian/status"],
  ["POST", "/api/obsidian/inspect", { path: "relative/path" }],
  ["GET", "/api/obsidian/note?path=..%2Fsecret.md"],
  ["POST", "/api/obsidian/copy/begin", {}],
  ["POST", "/api/obsidian/copy/files", { uploadId: "no-such-upload", files: [] }],
  ["POST", "/api/obsidian/copy/finish", { uploadId: "no-such-upload" }],
  ["DELETE", "/api/obsidian/copy"],
  ["GET", "/api/docs"],
  ["GET", "/api/docs/no-such-doc"],
  ["GET", "/api/mcp/hello"],
  ["GET", "/api/mcp/clients"],
  ["GET", "/api/mcp/pair/pending"],
  ["POST", "/api/mcp/pair/approve", { requestId: "no-such-request" }],
  ["GET", "/api/forge/target"],
  ["GET", "/api/logs"],
];

const recorded: Array<{ request: string; status: number; body: unknown }> = [];

describe("dashboard API golden", () => {
  it("answers the fixed request sequence", async () => {
    for (const [method, url, body] of REQUESTS) {
      const res = await fetch(base + url, {
        method,
        headers: body === undefined ? {} : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const raw = normalise(await res.text());
      let parsed: unknown = raw;
      try {
        parsed = scrub(JSON.parse(raw));
      } catch {
        // Not JSON: keep the text.
      }
      // The Help index lists every doc in docs/, which grows with every doc
      // written; its shape is the behaviour, its length is not.
      if (url === "/api/docs") parsed = shapeOf(parsed);
      recorded.push({ request: `${method} ${url}`, status: res.status, body: parsed });
    }
    if (process.env.UPDATE_GOLDEN === "1") {
      fs.writeFileSync(GOLDEN, `${JSON.stringify(recorded, null, 2)}\n`, "utf8");
    }
  });

  it("matches the recorded golden", () => {
    if (process.env.UPDATE_GOLDEN === "1") return;
    const pinned = JSON.parse(fs.readFileSync(GOLDEN, "utf8")) as typeof recorded;
    expect(recorded.map(r => r.request)).toEqual(pinned.map(r => r.request));
    recorded.forEach((r, i) => {
      expect(flatten(r), r.request).toEqual(flatten(pinned[i]));
    });
  });
});
