#!/usr/bin/env node
// The before-and-after behaviour harness.
//
// Every refactor PR must leave Vault answering exactly as it did. The unit and
// golden suites check that from the inside; this checks it from the OUTSIDE,
// the way a GM's Foundry or another MCP client meets Vault: it starts the real
// server (or talks to one already running, a Docker container included), asks
// a fixed set of questions through the MCP bridge, changes settings and
// personas through the dashboard API, and records everything it sees. Because
// it only speaks HTTP, it runs unchanged against any commit, before or after
// files move.
//
//   node scripts/behaviour/run.mjs record [--live] [--url <base>] [--out <file>]
//   node scripts/behaviour/run.mjs compare <before.json> <after.json>
//   node scripts/behaviour/run.mjs against <ref> [--live]
//
// Two modes:
//   exact (default)  A stand-in model (scripts/behaviour/fake-model.mjs)
//                    answers with scripted replies and records every request
//                    byte. Prompts, chosen lore, cleaned replies and dashboard
//                    answers must match the other recording byte for byte.
//   --live           The real Claude Code CLI on this computer answers. Its
//                    wording varies run to run, so each reply is judged on
//                    behaviour (facts mentioned, citations kept or stripped,
//                    lore gaps, refusals) and both recordings must pass. The
//                    dashboard answers must still match exactly.
//
// Usual use, from the PR branch, in the one checkout (no second clone):
//   npm run behaviour -- against main          # exact mode
//   npm run behaviour -- against main --live   # real Claude Code CLI
// It copies this harness to a temp folder (so the SAME harness records both
// sides), records the current commit, checks out <ref>, records it, checks
// the original branch out again and compares. It refuses on a dirty tree,
// because a checkout would carry uncommitted work across. Both commits use
// the installed node_modules, so it is for changes that leave
// package-lock.json alone, which every refactor PR does.
//
// Safety: a local run uses a throwaway config dir, settings file and lore
// folder, sets every key and the Discord token to empty so the operator's
// .env.local cannot log the bot in or spend money, and never touches the
// real campaign. --url talks to whatever server you name: point it only at a
// Vault set up for testing.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startFakeModel } from "./fake-model.mjs";
import { LORE_FILES, VAULT_NOTES, largeVault } from "./fixtures.mjs";
import { compareRecordings, judge, normalise } from "./lib.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// `against` runs a copy of this harness from a temp folder, so the same
// harness records both commits; the copy is told where the checkout is.
const ROOT = process.env.TUSKS_BEHAVIOUR_REPO || path.resolve(HERE, "..", "..");
const FOUNDRY_ORIGIN = "http://localhost:30000";
const PROTOCOL = "2025-06-18";
const LORE_GAP_REPLY = "I am unsure about this detail; the chronicle does not record it.";

// ---------------------------------------------------------------------------
// The scenarios. Each changes some settings, then asks questions. `reply` is
// what the stand-in model says in exact mode; `expect` is what must hold of a
// real model's answer in live mode.

const GM = { isGM: true };
const PLAYER = { isGM: false };

const SCENARIOS = [
  {
    id: "folder-stock",
    settings: { loreSource: "folder", includeReferences: false, speculativeMode: false },
    questions: [
      {
        text: "Who guards the gate of Place-Delta?",
        asker: GM,
        reply: "PC-Alpha guards the gate of Place-Delta. [SOURCE DOCUMENT: characters.md]",
        expect: { answered: true, mentions: ["PC-Alpha"], citations: false, loreGap: false },
      },
      {
        text: "When does the Order-Kappa meet?",
        asker: GM,
        reply: "At dusk. [notes.txt]",
        expect: { answered: true, mentions: ["dusk"], citations: false, loreGap: false },
      },
      {
        text: "What is the name of PC-Alpha's mother?",
        asker: GM,
        reply: LORE_GAP_REPLY,
        expect: { answered: true, loreGap: true },
      },
      {
        text: "Say nothing at all.",
        asker: GM,
        reply: "",
        // Live mode cannot force an empty reply, so it is checked only exactly.
        liveSkip: true,
      },
    ],
  },
  {
    id: "folder-references",
    settings: { includeReferences: true },
    questions: [
      {
        text: "What did PC-Beta once lose a fight to?",
        asker: GM,
        reply: "A goose. [characters.md]",
        expect: { answered: true, mentions: ["goose"], loreGap: false },
      },
    ],
  },
  {
    id: "speculative-guardrails",
    settings: {
      includeReferences: false,
      speculativeMode: true,
      guardrails: { dangerous: true, harassment: true, hate: true, sexual: true },
    },
    questions: [
      {
        text: "Who is most likely to rule Place-Delta next?",
        asker: GM,
        reply: "PC-Gamma, most likely, since the merchant wants to rule it.",
        expect: { answered: true, mentions: ["PC-Gamma"] },
      },
    ],
  },
  {
    id: "custom-persona",
    settings: {
      speculativeMode: false,
      guardrails: { dangerous: false, harassment: false, hate: false, sexual: false },
    },
    persona: {
      name: "Harbour Archivist",
      description: "A dry, precise keeper of records.",
      prompt: "You are the Harbour Archivist. Answer in one short sentence, and always end with the word 'Recorded.'",
    },
    questions: [
      {
        // The folder lore says whom PC-Beta serves, and nowhere where PC-Beta
        // lives, so only this one has an answer a cite-or-refuse bot can give.
        text: "Who does PC-Beta serve?",
        asker: GM,
        reply: "PC-Beta serves the Order-Kappa. Recorded.",
        expect: { answered: true, mentions: ["Order-Kappa", "Recorded"] },
      },
    ],
  },
  {
    id: "player-ceiling",
    settings: { surfaces: { foundry: { enabled: true, allowPlayers: false } } },
    questions: [
      {
        text: "Who guards the gate?",
        asker: PLAYER,
        reply: "unused",
        expect: { refusedBy: "allowPlayers" },
      },
    ],
  },
  {
    id: "paused",
    settings: { surfaces: { foundry: { enabled: true, allowPlayers: true } }, botPaused: true },
    questions: [{ text: "Who guards the gate?", asker: GM, reply: "unused", expect: { skipped: "paused" } }],
  },
  {
    id: "obsidian-whole",
    settings: { botPaused: false, loreSource: "obsidian", obsidianVaultPath: "<VAULT_SMALL>" },
    questions: [
      {
        text: "Who does PC-Beta serve?",
        asker: GM,
        reply: "PC-Beta serves the Order-Kappa. [People/PC-Beta.md]",
        // The note links [[Order-Kappa|the Order]], and the reader shows a
        // link by its display text, so "the Order" is a right answer too.
        expect: { answered: true, mentions: ["Order"], citations: false },
      },
    ],
  },
  {
    id: "obsidian-mapped",
    settings: { loreSource: "obsidian", obsidianVaultPath: "<VAULT_LARGE>", useVaultMap: true },
    buildMap: true,
    questions: [
      {
        text: "What is Token-07?",
        asker: GM,
        reply: "Token-07 is entry 07 of the Order-Kappa ledger. [Ledger/Token-07.md]",
        expect: { answered: true, mentions: ["07"], citations: false },
      },
    ],
  },
];

/** Dashboard reads recorded after every scenario. */
const API_READS = [
  "/api/status",
  "/api/settings",
  "/api/knowledge",
  "/api/personas",
  "/api/lore-gaps",
  "/api/clarifications",
  "/api/obsidian/status",
  "/api/providers",
];

// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { command, live: false, url: null, out: null, files: [] };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--live") opts.live = true;
    else if (a === "--url") opts.url = rest[++i];
    else if (a === "--out") opts.out = rest[++i];
    else opts.files.push(a);
  }
  return opts;
}

function writeTree(dir, files) {
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  }
}

/** Start the server from this checkout in a sandbox. Returns its base URL. */
async function launchLocal(sandbox, initialSettings) {
  const tsx = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  if (!fs.existsSync(tsx)) throw new Error(`tsx not found at ${tsx}; run npm ci first`);
  fs.writeFileSync(sandbox.settings, JSON.stringify(initialSettings, null, 2));
  const port = 4100 + Math.floor(Math.random() * 800);
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: "127.0.0.1",
    TUSKS_VAULT_CONFIG_DIR: sandbox.config,
    TUSKS_VAULT_SETTINGS_PATH: sandbox.settings,
    TUSKS_VAULT_OPEN_BROWSER: "0",
    // The loader carries files from <repo>/Lore into an external lore folder
    // on boot. The sandbox lore folder is external and is deleted afterwards,
    // so without this the run would carry the operator's own ./Lore away with
    // it. The loader skips that step under a test runner; nothing else reads
    // NODE_ENV except as "is it production".
    NODE_ENV: "test",
    // Set, and empty, so .env.local cannot fill them: no Discord login, no
    // paid key, whatever the operator's own install holds.
    DISCORD_TOKEN: "",
    GEMINI_API_KEY: "",
    OPENROUTER_API_KEY: "",
    API_KEY: "",
  };
  // The lore folder comes from settings, so the Obsidian scenarios can switch
  // source; an explicit lore-path override would outrank the vault.
  delete env.TUSKS_VAULT_LORE_PATH;

  const child = spawn(process.execPath, [tsx, "server.ts"], { cwd: ROOT, env });
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  let exited = null;
  child.on("exit", (code) => (exited = code));

  const stop = () => {
    if (exited !== null) return;
    if (process.platform === "win32") spawn("taskkill", ["/F", "/T", "/PID", String(child.pid)], { stdio: "ignore" });
    else child.kill("SIGTERM");
  };

  let bound = port;
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    if (exited !== null) throw new Error(`server exited (${exited}) before answering:\n${output}`);
    const m = /running on https?:\/\/[^\s:]+:(\d+)/i.exec(output);
    if (m) bound = Number(m[1]);
    try {
      const res = await fetch(`http://127.0.0.1:${bound}/api/status`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return { base: `http://127.0.0.1:${bound}`, stop, output: () => output };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  stop();
  throw new Error(`server did not answer within 180s:\n${output}`);
}

function client(base) {
  async function api(method, pathname, body) {
    const res = await fetch(`${base}${pathname}`, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(300_000),
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, body: json };
  }

  let token = null;
  let sessionId = null;
  let rid = 0;

  async function rpc(method, params) {
    const headers = {
      "content-type": "application/json",
      origin: FOUNDRY_ORIGIN,
      "mcp-protocol-version": PROTOCOL,
      authorization: `Bearer ${token}`,
    };
    if (sessionId) headers["mcp-session-id"] = sessionId;
    const res = await fetch(`${base}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: `r${++rid}`, method, params }),
      signal: AbortSignal.timeout(300_000),
    });
    if (!sessionId) sessionId = res.headers.get("mcp-session-id");
    return res.json();
  }

  async function pairFoundry() {
    const requested = await fetch(`${base}/api/mcp/pair/request`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: FOUNDRY_ORIGIN },
      body: JSON.stringify({ surface: "foundry", clientName: "Behaviour harness", worldTitle: "A World" }),
    });
    const { requestId } = await requested.json();
    await api("POST", "/api/mcp/pair/approve", { requestId });
    const status = await fetch(`${base}/api/mcp/pair/status?requestId=${requestId}`, { headers: { origin: FOUNDRY_ORIGIN } });
    token = (await status.json()).token;
    if (!token) throw new Error("pairing did not hand over a token");
    await rpc("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "behaviour-harness", version: "1" } });
  }

  let askerSeq = 0;
  async function askLore(text, asker) {
    // A fresh asker id per question, so the per-asker cooldown never fires.
    const who = { id: `asker-${++askerSeq}`, displayName: "Tester", ...asker };
    const res = await rpc("tools/call", { name: "ask_lore", arguments: { question: text, asker: who } });
    const result = res.result ?? {};
    const meta = result._meta?.["tusks-vault"] ?? {};
    return {
      isError: Boolean(result.isError),
      text: result.content?.[0]?.text ?? null,
      answered: !result.isError && !meta.skipped && !meta.refusedBy,
      skipped: meta.skipped,
      refusedBy: meta.refusedBy,
      loreGapRecorded: meta.loreGapRecorded,
      declined: meta.declined,
      declineKind: meta.declineKind,
      modelUsed: meta.modelUsed,
      rpcError: res.error ?? undefined,
    };
  }

  return { api, pairFoundry, askLore };
}

async function readApi(api) {
  const out = {};
  for (const p of API_READS) out[p] = await api("GET", p);
  const docs = await api("GET", "/api/docs");
  // The doc list only: doc text changes with docs PRs, which is not behaviour.
  out["/api/docs"] = { status: docs.status, slugs: Array.isArray(docs.body) ? docs.body.map((d) => d.slug ?? d) : docs.body };
  return out;
}

/** Every file under <repo>/Lore, relative, so a run can prove it left them. */
function repoLoreFiles() {
  const root = path.join(ROOT, "Lore");
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => path.relative(root, path.join(d.parentPath ?? d.path, d.name)));
}

async function record(opts) {
  const live = opts.live;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tusks-behaviour-"));
  const sandbox = {
    root: tmp,
    config: path.join(tmp, "config"),
    settings: path.join(tmp, "settings.json"),
    lore: path.join(tmp, "lore"),
    vaultSmall: path.join(tmp, "vault-small"),
    vaultLarge: path.join(tmp, "vault-large"),
  };
  for (const d of [sandbox.config, sandbox.lore, sandbox.vaultSmall, sandbox.vaultLarge]) fs.mkdirSync(d, { recursive: true });
  writeTree(sandbox.lore, LORE_FILES);
  writeTree(sandbox.vaultSmall, VAULT_NOTES);
  writeTree(sandbox.vaultLarge, largeVault());

  const model = live ? null : await startFakeModel();
  const providerSettings = live
    ? { provider: "claudeCode" }
    : { provider: "ollama", ollamaBaseUrl: model.baseUrl, proModel: "behaviour-model", flashModel: "behaviour-model" };

  let server = null;
  let base = opts.url;
  const loreBefore = repoLoreFiles();
  let loreLost = [];
  try {
    if (!base) {
      server = await launchLocal(sandbox, {
        ...providerSettings,
        loreFolderPath: sandbox.lore,
        loreSource: "folder",
        surfaces: { discord: { enabled: false }, foundry: { enabled: true, allowPlayers: true }, mcp: { enabled: true } },
      });
      base = server.base;
    } else {
      // A server you named: it must already have the fixture lore as its lore
      // folder (mount scripts/behaviour fixtures there). Provider settings are
      // applied through the API like any other setting.
      const r = await fetch(`${base}/api/settings`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...providerSettings, surfaces: { foundry: { enabled: true, allowPlayers: true }, mcp: { enabled: true } } }),
      });
      if (!r.ok) throw new Error(`could not configure ${base}: HTTP ${r.status}`);
    }

    const c = client(base);
    await c.pairFoundry();
    const subs = {
      [sandbox.lore]: "<LORE>",
      [sandbox.vaultSmall]: "<VAULT_SMALL>",
      [sandbox.vaultLarge]: "<VAULT_LARGE>",
      [sandbox.config]: "<CONFIG>",
      [sandbox.root]: "<SANDBOX>",
      [ROOT]: "<REPO>",
      [base]: "<BASE>",
      ...(model ? { [model.baseUrl]: "<MODEL>" } : {}),
    };
    const place = (v) =>
      JSON.parse(JSON.stringify(v).replaceAll('"<VAULT_SMALL>"', JSON.stringify(sandbox.vaultSmall)).replaceAll('"<VAULT_LARGE>"', JSON.stringify(sandbox.vaultLarge)));

    const asks = [];
    const api = {};
    for (const s of SCENARIOS) {
      const setup = {};
      if (s.settings) setup.settings = await c.api("POST", "/api/settings", place(s.settings));
      if (s.persona) {
        const created = await c.api("POST", "/api/personas", s.persona);
        setup.persona = created;
        const id = created.body?.id ?? created.body?.persona?.id;
        if (id) setup.activate = await c.api("PATCH", "/api/personas/active", { id });
      }
      if (s.buildMap) {
        const built = await fetch(`${base}/api/obsidian/map/build`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ mechanicalOnly: true }),
        });
        // Progress events are throttled by the clock (one per 250 ms at most),
        // so how many arrive depends on machine speed. Keep the sequence of
        // event kinds with repeats collapsed: progress, then done.
        const kinds = (await built.text()).split("\n").filter((l) => l.startsWith("event:"));
        setup.map = { status: built.status, events: kinds.filter((k, i) => k !== kinds[i - 1]) };
      }
      for (const q of s.questions) {
        if (live && q.liveSkip) continue;
        if (model) model.reply(q.reply);
        const got = await c.askLore(q.text, q.asker);
        const entry = { scenario: s.id, question: q.text, got };
        if (model) entry.sent = model.take().map((b) => JSON.parse(b));
        if (live) {
          entry.failures = judge(q.expect ?? {}, got);
          entry.got = { ...got, text: got.text }; // kept for the reader; not compared
        }
        asks.push(entry);
        process.stdout.write(`  ${s.id}: ${q.text}${live && entry.failures.length ? "  FAILED" : ""}\n`);
        if (live && entry.failures.length) {
          process.stdout.write(`    ${entry.failures.join("; ")}\n    reply: ${JSON.stringify(got.text ?? null)}\n`);
        }
      }
      api[s.id] = { setup, reads: await readApi(c.api) };
    }

    const data = normalise({ asks, api }, subs);
    if (live) {
      // Wording and model detail vary run to run; keep them for reading only.
      for (const a of data.asks) a.got = { ...a.got, text: `<LIVE> ${a.got.text ?? ""}`, modelUsed: "<LIVE>" };
    }
    return { harness: 1, mode: live ? "live" : "exact", target: opts.url ? "url" : "local", data };
  } finally {
    server?.stop();
    await model?.close();
    // Second line behind NODE_ENV: whatever left <repo>/Lore during the run is
    // in the sandbox, so the sandbox is kept rather than deleted.
    const loreAfter = new Set(repoLoreFiles());
    loreLost = loreBefore.filter((f) => !loreAfter.has(f));
    if (loreLost.length) {
      console.error(
        `\nSTOP: ${loreLost.length} file(s) left ${path.join(ROOT, "Lore")} during this run:\n` +
          loreLost.map((f) => `  ${f}`).join("\n") +
          `\nThe sandbox was NOT deleted; move them back from ${sandbox.lore}\n`,
      );
      throw new Error("the run moved files out of <repo>/Lore");
    }
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      /* a temp dir that will not delete is not a failed run */
    }
  }
}

function git(args) {
  const r = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

/** Record HEAD and <ref> with one copy of this harness, then compare. */
async function against(opts) {
  const ref = opts.files[0];
  if (!ref) throw new Error("usage: against <ref> [--live]");
  if (git(["status", "--porcelain", "--untracked-files=no"])) {
    throw new Error("the working tree has uncommitted changes; commit or stash them first");
  }
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]);
  const start = branch === "HEAD" ? git(["rev-parse", "HEAD"]) : branch;
  if (git(["rev-parse", "HEAD:package-lock.json"]) !== git(["rev-parse", `${ref}:package-lock.json`])) {
    console.warn("warning: package-lock.json differs between the two commits; both run on the installed modules");
  }

  const copy = fs.mkdtempSync(path.join(os.tmpdir(), "tusks-behaviour-harness-"));
  for (const f of fs.readdirSync(HERE)) {
    if (f.endsWith(".mjs") && !f.endsWith(".test.mjs")) fs.copyFileSync(path.join(HERE, f), path.join(copy, f));
  }
  const mode = opts.live ? ["--live"] : [];
  const out = { after: path.join(copy, "after.json"), before: path.join(copy, "before.json") };
  const run = (file) => {
    const r = spawnSync(process.execPath, [path.join(copy, "run.mjs"), "record", ...mode, "--out", file], {
      cwd: ROOT,
      env: { ...process.env, TUSKS_BEHAVIOUR_REPO: ROOT },
      stdio: "inherit",
    });
    // A failed live check still writes its recording; a missing one means the
    // run itself broke, and the other side must not start.
    if (!fs.existsSync(file)) throw new Error(`recording failed (exit ${r.status}); stopping before the other side runs`);
  };
  try {
    console.log(`recording ${start} (after)`);
    run(out.after);
    git(["checkout", "--quiet", ref]);
    try {
      console.log(`recording ${ref} (before)`);
      run(out.before);
    } finally {
      git(["checkout", "--quiet", start]);
    }
    const [a, b] = [out.before, out.after].map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
    report(a, b);
  } finally {
    fs.rmSync(copy, { recursive: true, force: true });
  }
}

function report(a, b) {
  const problems = compareRecordings(a, b);
  if (problems.length === 0) {
    console.log(`SAME: ${a.data.asks.length} answers and every dashboard read match (${a.mode} mode).`);
    return;
  }
  console.log(`DIFFERENT: ${problems.length} difference(s):\n`);
  for (const p of problems) console.log(`- ${p}`);
  process.exitCode = 1;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.command === "against") return against(opts);
  if (opts.command === "record") {
    const out = opts.out ?? path.join(os.tmpdir(), `tusks-behaviour-${opts.live ? "live" : "exact"}.json`);
    const rec = await record(opts);
    fs.writeFileSync(out, JSON.stringify(rec, null, 2) + "\n");
    const failures = rec.data.asks.flatMap((a) => a.failures ?? []);
    console.log(`\nrecorded ${rec.data.asks.length} answers (${rec.mode} mode) to ${out}`);
    if (failures.length) {
      console.log(`${failures.length} live check(s) failed in this recording`);
      process.exitCode = 1;
    }
    return;
  }
  if (opts.command === "compare" && opts.files.length === 2) {
    const [a, b] = opts.files.map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
    return report(a, b);
  }
  console.log(
    "usage:\n  node scripts/behaviour/run.mjs against <ref> [--live]\n  node scripts/behaviour/run.mjs record [--live] [--url <base>] [--out <file>]\n  node scripts/behaviour/run.mjs compare <before.json> <after.json>"
  );
  process.exitCode = 2;
}

main().catch((err) => {
  console.error(err.stack ?? String(err));
  process.exitCode = 1;
});
