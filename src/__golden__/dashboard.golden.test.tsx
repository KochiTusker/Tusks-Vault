// @vitest-environment jsdom
//
// Characterisation of the dashboard: what it draws, and every request it
// makes, from first paint through each view and every button in it. The
// safety net for refactoring the dashboard (decision 0003): a refactor
// changes nothing here, so a changed URL, method, body, header, refetch,
// error message or screen fails it.
//
// One journey, run in eleven worlds, then a short one per failing read:
//   recorded     the answers the dashboard API golden recorded from the real
//                routers (server/__golden__/api.golden.json, the last answer
//                to each GET), with fixed fills for what it records by shape
//                or not at all; every write succeeds
//   configured   an install with every card in use: a stored key, models,
//                Discord set up, a lore gap, log lines, a pending pairing and
//                a paired client, an update waiting, a vault, Tomes; every
//                write succeeds
//   configured, writes refused   the same, every write answers 400 {error}
//   configured, writes refused without a reason   400 {}, so each fallback
//                                message shows
//   configured, server error     the same, every write answers a 500 that
//                                is not JSON
//   configured, writes cannot connect   every write rejects, as when the
//                                server stops between a read and a write
//   configured, reads fail       every read but the lists answers 500
//                                {error}; each confirm is declined
//   configured, reads fail once a view is drawn   each view is drawn
//                                from good answers, then reads answer 500
//                                {error} while its buttons are pressed
//   configured, the folder list read fails   it answers 500 {error}, which
//                                stops the dashboard, recorded as such
//   configured, reads fail without JSON   every read answers a 500 that is
//                                not JSON
//   offline      every request rejects, as when the server is down
//   one read fails: <url>   for each read, that read alone answers 500
//                {error}; boot and each view only
//   one read fails without JSON: <url>   the same, a 500 that is not JSON
// In each: first paint, the boot's requests, each view, then in each view
// every text field filled, every enabled button pressed once (see the walk
// in journey(); a button that is never enabled when its turn comes is listed
// under "never pressed"), every dropdown choice made, every checkbox ticked
// and back, every radio chosen, every slider moved to each end and back, and
// Enter pressed in every field; then the developer mode unlock, a lore file
// upload, one poll interval, and what the dashboard left in local storage.
// Each confirm question and each copy to the clipboard is kept with the
// console lines, and the page's own <html> attributes with each screen. After each press
// the clock moves two seconds in quarter-second steps, and each step where
// the page's text changes is kept: a delay changed by less than that slips
// through. Each request is kept in order
// with its method, URL, every header and its body; each step keeps what the
// dashboard logged. Screens are kept as digests, and in full (under "pages")
// for the screens a person lands on; on a mismatch the test writes the
// step's screens to a scratch folder and names it.
//
// Every fetch call in src/ is reached: a test reads each call's method, URL
// and the keys of a literal JSON body, and fails when no recorded request
// matches all three (NOT_REACHED, empty, lists any exception).
//
// Time is fake and fixed (timers, Date, time zone and locale), so polls,
// debounces and "saved" flashes happen at the same point on every machine.
// Re-recording the API golden means re-recording this one. Re-record only for
// an intended change, and review it line by line:
//   UPDATE_GOLDEN=1 npx vitest run src/__golden__/dashboard.golden.test.tsx

process.env.TZ = "UTC";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, describe, expect, it, vi } from "vitest";

const ROOT = path.resolve(__dirname, "..", "..");
// The recording: every world's steps in one file, and each screen kept in
// full as its own file, so each stays well inside the release audit's
// size limit for a file it scans.
const GOLDEN_DIR = path.join(ROOT, "src", "__golden__", "dashboard");
const WORLDS_FILE = path.join(GOLDEN_DIR, "worlds.json");
const PAGES_DIR = path.join(GOLDEN_DIR, "pages");
const API = JSON.parse(fs.readFileSync(path.join(ROOT, "server", "__golden__", "api.golden.json"), "utf8")) as Array<{
  request: string;
  status: number;
  body: unknown;
}>;

// ── fixed time, zone and locale ──────────────────────────────────────────

const NOW = Date.parse("2026-01-02T12:00:00.000Z");
const WHEN = "2026-01-02T11:00:00.000Z";
const LOCALE = "en-US";
/** No locale, or an empty list of them, means the machine's own: pin it. */
const pin = (locales: unknown) => (locales == null || (Array.isArray(locales) && locales.length === 0) ? LOCALE : locales);
const withLocale =
  <T extends (...a: any[]) => any>(orig: T) =>
  function (this: unknown, locales?: unknown, ...rest: unknown[]) {
    return orig.call(this, pin(locales), ...rest);
  };
Date.prototype.toLocaleString = withLocale(Date.prototype.toLocaleString);
Date.prototype.toLocaleDateString = withLocale(Date.prototype.toLocaleDateString);
Date.prototype.toLocaleTimeString = withLocale(Date.prototype.toLocaleTimeString);
Number.prototype.toLocaleString = withLocale(Number.prototype.toLocaleString);
{
  const compare = String.prototype.localeCompare;
  String.prototype.localeCompare = function (this: string, that: string, locales?: string | string[], opts?: Intl.CollatorOptions) {
    return compare.call(this, that, pin(locales) as string, opts);
  };
}
for (const name of ["DateTimeFormat", "NumberFormat", "RelativeTimeFormat", "Collator", "PluralRules", "ListFormat"] as const) {
  const Orig = Intl[name] as unknown as new (...a: unknown[]) => unknown;
  (Intl as unknown as Record<string, unknown>)[name] = function (locales?: unknown, opts?: unknown) {
    return new Orig(pin(locales), opts);
  };
}

// jsdom draws no layout, so there is nothing to scroll to.
Element.prototype.scrollIntoView = function () {};
window.scrollTo = () => {};

// ── the worlds ───────────────────────────────────────────────────────────

type Answer = { status: number; body: unknown; text?: string; type?: string };
type World = {
  name: string;
  get: (key: string) => Answer | undefined;
  write: (key: string, body?: string) => Answer | "reject";
  offline?: boolean;
  /** Each confirm question is answered "Cancel". */
  declines?: boolean;
  /** Boot and each view's page only: no fields, buttons or switches. */
  short?: boolean;
  /** The dashboard is expected to stop (a render throws) in this world. */
  stops?: boolean;
};

/** The API golden writes per-run values as placeholders; the dashboard needs
 *  real ones, so each becomes a fixed time or a numbered id. */
function realise(v: unknown, ids: { n: number }): unknown {
  if (Array.isArray(v)) return v.map(x => realise(x, ids));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, realise(x, ids)]));
  if (typeof v !== "string") return v;
  if (/^<(createdAt|updatedAt|timestamp|TIME)>$/.test(v)) return WHEN;
  if (v === "<id>") return `id-${++ids.n}`;
  if (/^<(mtimeMs|modifiedMs|uptimeMs|uptime)>$/.test(v)) return NOW - 3_600_000;
  return v;
}

const recordedGets = new Map<string, Answer>();
const recordedWrites = new Map<string, Answer>();
{
  const ids = { n: 0 };
  for (const r of API) {
    const answer = { status: r.status, body: realise(r.body, ids) };
    if (r.request.startsWith("GET ")) recordedGets.set(r.request.slice(4), answer);
    else if (r.status < 300) recordedWrites.set(r.request, answer);
  }
}
// Recorded by shape only, or not recorded at all (each needs a live service,
// a git checkout or the docs folder).
const DOCS = [
  { path: "getting-started/installation.md", slug: "getting-started-installation", title: "Installation" },
  { path: "lore/obsidian-vault.md", slug: "lore-obsidian-vault", title: "Obsidian vault" },
];
recordedGets.set("/api/docs", { status: 200, body: { docs: DOCS } });
// A fresh install has no key, so the model list says why it is empty.
recordedGets.set("/api/models", { status: 200, body: { available: false, reason: "Reason-Alpha" } });
// The two folder probes look at the computer, so the API golden does not
// record them: a fresh install with no Tusks-Lore folder beside it and no
// Tomes, here; one with both in the configured world.
recordedGets.set("/api/integrations/tusks-lore", {
  status: 200,
  body: {
    resolution: "fallback",
    isExternal: false,
    loreRoot: "/app/Lore",
    loreRootExists: true,
    knowledgeDir: "/app/Lore",
  },
});
recordedGets.set("/api/integrations/tomes", {
  status: 200,
  body: { probe: { found: false, sessionsPath: null, campaignCount: 0, chronicleCount: 0, alreadyImported: 0 }, chronicles: [] },
});

recordedGets.set("/api/docs/getting-started-installation", {
  status: 200,
  body: { ...DOCS[0], content: "# Installation\n\nRun **install-tusks-vault** and open the dashboard.\n\n- one\n- two\n" },
});

const commit = (n: number) => ({
  sha: String(n).repeat(40).slice(0, 40),
  shortSha: String(n).repeat(7).slice(0, 7),
  subject: `Change ${n}`,
  author: "Author-Alpha",
  date: WHEN,
  relative: "1 hour ago",
});
const settings = recordedGets.get("/api/settings")!.body as Record<string, unknown>;
const configuredGets = new Map<string, Answer>(recordedGets);
const set = (k: string, body: unknown) => configuredGets.set(k, { status: 200, body });
set("/api/settings", {
  ...settings,
  provider: "openrouter",
  proModel: "vendor/pro-x",
  flashModel: "vendor/flash-x",
  defaultTier: "flash",
  botName: "Token-Bot",
  speculativeMode: true,
  includeReferences: false,
  botPaused: true,
});
set("/api/keys", {
  keys: [
    { id: "key-1", provider: "openrouter", label: "Main", tier: "n/a", maskedKey: "sk-or-…abcd", createdAt: WHEN },
    { id: "key-2", provider: "gemini", label: "Spare", tier: "paid", maskedKey: "AIza…wxyz", createdAt: WHEN },
  ],
  active: "key-1",
});
set("/api/models", {
  available: true,
  models: [
    { id: "vendor/pro-x", displayName: "Pro X", verification: "verified" },
    { id: "vendor/flash-x", displayName: "Flash X", verification: "unavailable", verificationReason: "Refused-Alpha" },
    // Free, so picking it asks for consent to share lore with its host.
    { id: "vendor/free-x", displayName: "Free X", verification: "verified" },
  ],
  // A slot to probe, so "probe the models" shows.
  probeSlot: "openrouter:n/a",
  probedAt: WHEN,
});
// The OpenRouter catalogue, as both the model picker and the model browser
// read it. It needs the network, so the API golden does not record it.
const row = (id: string, name: string, tier: string, inputPerM: number, outputPerM: number) => ({
  id,
  name,
  vendor: "vendor",
  tier,
  inputPerM,
  outputPerM,
  contextLength: 200_000,
  maxCompletionTokens: 32_000,
  isFree: inputPerM === 0,
  isModerated: false,
  supportsImages: false,
  grades: { cost: "A", accuracy: "B", maturity: null, overall: "B", measured: ["cost", "accuracy"] },
});
set("/api/openrouter/models", {
  fetchedAt: WHEN,
  models: [row("vendor/pro-x", "Pro X", "comparable", 3, 15), row("vendor/flash-x", "Flash X", "cheaper", 0.3, 2.5), row("vendor/free-x", "Free X", "free", 0, 0)],
  vendors: [{ vendor: "vendor", label: "Vendor-Alpha" }],
  benchmark: { id: "vendor/pro-x", inputPerM: 3, outputPerM: 15 },
  policies: [{ name: "Host-Alpha", trains: false, retains: false, retentionDays: null }],
});
configuredGets.set("/api/openrouter/models?refresh=1", configuredGets.get("/api/openrouter/models")!);
set("/api/discord", {
  appId: "100000000000000001",
  appIdConfigured: true,
  tokenConfigured: true,
  maskedToken: "MTAw…wxyz",
  status: "Online",
  inviteUrl: "https://example.invalid/invite",
});
// Claude Code installed and signed in, part-way through signing in again:
// the link is shown, so the code box, Finish, Cancel and Sign out are drawn.
set("/api/claude-code/status", { installed: true, version: "2.1.330 (Claude Code)", authenticated: true, models: ["sonnet"] });
set("/api/claude-code/sign-in", { state: "waiting", url: "https://claude.ai/oauth/authorize?code=true&state=State-Alpha" });
set("/api/status", { version: "1.1.0", status: "Online", botName: "Token-Bot", guilds: 2, generating: false });
set("/api/lore-gaps", [{ id: "gap-1", question: "Who rules Place-Delta?", timestamp: WHEN, status: "open" }]);
set("/api/logs", ["[info] Ready", "[warn] Slow answer"]);
set("/api/mcp/pair/pending", {
  pending: {
    requestId: "req-1",
    code: "123-456",
    origin: "http://127.0.0.1:30000",
    surface: "foundry",
    clientName: "Foundry VTT",
    worldTitle: "World-Alpha",
    foundryVersion: "13",
    expiresAt: NOW + 60_000,
  },
});
set("/api/mcp/clients", {
  clients: [{ id: "client 1/a", label: "Foundry VTT", origin: "http://127.0.0.1:30000", surface: "foundry", createdAt: WHEN, lastSeenAt: WHEN }],
});
set("/api/updates/check", {
  isGitInstall: true,
  gitAvailable: true,
  installedViaGit: true,
  branch: "main",
  clean: true,
  head: commit(1),
  remoteHead: commit(2),
  pendingCommits: [commit(2)],
  aheadCommits: [],
  lastFetchAt: WHEN,
  local: { sha: commit(1).sha, subject: "Change 1", relative: "2 hours ago" },
  remote: { sha: commit(2).sha, subject: "Change 2", relative: "1 hour ago" },
  commitsBehind: 1,
  isBehind: true,
  error: null,
  // The developer remote, so the developer sign-in shows.
  remoteName: "dev",
});
set("/api/integrations/tusks-lore", {
  resolution: "settings",
  isExternal: true,
  loreRoot: "/Campaign-Lore",
  loreRootExists: true,
  knowledgeDir: "/Campaign-Lore",
});
set("/api/integrations/tomes", {
  probe: { found: true, sessionsPath: "/Tusks-Tomes/Sessions", repoPath: "/Tusks-Tomes", campaignCount: 1, chronicleCount: 2, alreadyImported: 1 },
  chronicles: [
    { campaign: "World-Alpha", filename: "Session 1.md", size: 2048, alreadyImported: true },
    { campaign: "World-Alpha", filename: "Session 2.md", size: 4096, alreadyImported: false },
  ],
});
set("/api/obsidian/status", {
  loreSource: "obsidian",
  useVaultMap: true,
  vaultPath: "/vaults/Vault-Alpha",
  vaultExists: true,
  folderWindow: "computer",
  browserCopy: null,
  map: { builtAt: WHEN, notes: 12, summarised: 10 },
});
/** The same install on a cloud host: the vault is a copy the browser sent,
 *  this run (`exists`) or before a restart. */
const readInBrowser = (exists: boolean): Answer => ({
  status: 200,
  body: {
    ...(configuredGets.get("/api/obsidian/status")!.body as Record<string, unknown>),
    vaultPath: "/tmp/copy/vaults/Vault-Alpha",
    vaultExists: exists,
    folderWindow: "browser",
    browserCopy: "Vault-Alpha",
  },
});

/** jsdom reads a real File on a timer, and the timers here are fake: a note
 *  answers its text at once instead. */
const NOTE = { name: "Note-Alpha.md", size: 12, lastModified: 0, text: async () => "# Note-Alpha" };
/** The folder the browser's folder window hands back: an Obsidian vault
 *  holding one note. */
const FOLDER = {
  kind: "directory",
  name: "Vault-Alpha",
  async *values() {
    yield { kind: "directory", name: ".obsidian", async *values() {} };
    yield { kind: "file", name: "Note-Alpha.md", getFile: async () => NOTE };
  },
};
/** What the server answers when that folder has been sent. */
const COPIED = {
  ok: true,
  path: "/tmp/copy/vaults/Vault-Alpha",
  isObsidianVault: true,
  noteCount: 1,
  folders: [{ name: "(root)", count: 1 }],
  frontmatterKeys: [],
  notesWithAliases: 0,
};

/** A successful write: what the API golden recorded for that request when
 *  it has one, a persona for the routes that hand one back, else a plain ok. */
/** What the server holds that a write changes and a later read shows:
 *  whether a developer sign-in is held, and which stored key answers (so a
 *  switch to the Gemini key shows Gemini's model list and its probe).
 *  Reset for each world. */
const held = { devCredential: false, channel: "key-1", drawn: false };

function succeed(key: string, body?: string): Answer {
  if (key === "POST /api/active-channel") {
    const { kind, id } = JSON.parse(body ?? "{}") as { kind?: string; id?: string };
    held.channel = kind === "key" && id ? id : (kind ?? held.channel);
  }
  if (key === "POST /api/updater/dev-credential") {
    held.devCredential = true;
    return { status: 200, body: { ok: true, reason: "Signed in as Author-Alpha." } };
  }
  if (key === "DELETE /api/updater/dev-credential") held.devCredential = false;
  if (key === "POST /api/discord/verify") return VERIFIED;
  if (key === "POST /api/obsidian/pick-folder") return { status: 200, body: { ok: true, path: "/vaults/Vault-Beta" } };
  if (key === "POST /api/obsidian/copy/begin") return { status: 200, body: { ok: true, uploadId: "upload-1" } };
  if (key === "POST /api/obsidian/copy/files") return { status: 200, body: { ok: true, received: 1, skipped: 0 } };
  if (key === "POST /api/obsidian/copy/finish") return { status: 200, body: COPIED };
  const hit = recordedWrites.get(key);
  if (hit) return hit;
  if (/^POST \/api\/personas\/(clone\/|generate)/.test(key)) {
    return { status: 201, body: { id: "persona-1", name: "Persona-Omega", description: "Fixed", prompt: "You are Persona-Omega." } };
  }
  if (/^POST \/api\/keys\/[^/]+\/test$/.test(key)) return { status: 200, body: { ok: true, modelCount: 12 } };
  if (key === "POST /api/updates/apply") {
    // The update runs as an event stream: a line of output, then the result.
    const done = { ok: true, applied: true, alreadyUpToDate: false, depsChanged: false, exitCode: 0, message: "Updated", restartRequired: true };
    return {
      status: 200,
      body: null,
      type: "text/event-stream",
      text: `event: line\ndata: ${JSON.stringify({ stream: "stdout", line: "Fast-forward" })}\n\nevent: done\ndata: ${JSON.stringify(done)}\n\n`,
    };
  }
  return { status: 200, body: { ok: true, message: "Done" } };
}
// A token check passes even where writes are refused, so the save it
// unlocks is reached and is what gets refused.
const VERIFIED: Answer = { status: 200, body: { ok: true, botName: "Token-Bot", appId: "100000000000000001" } };
const refuse = (key: string): Answer => (key === "POST /api/discord/verify" ? VERIFIED : { status: 400, body: { error: "Refused-Alpha" } });
// A refusal with no reason in it, for each "data.error || fallback" message.
const refuseSilently = (key: string): Answer => (key === "POST /api/discord/verify" ? VERIFIED : { status: 400, body: {} });
const breakDown = (): Answer => ({ status: 500, body: null, text: "<html>Internal Server Error</html>", type: "text/html" });
const readFails = (): Answer => ({ status: 500, body: { error: "Broken-Alpha" } });
/** Reads whose {error} answer stops the whole dashboard: it maps over the
 *  answer, and no error boundary catches the throw. Every read that answers
 *  a list, and these. */
const stops = (k: string): boolean => Array.isArray(configured(k)?.body);
/** List reads drawn only on a sub-tab a short pass never opens. */
const IN_SUB_TABS = ["/api/logs", "/api/lore-gaps"];
/** Every read a configured install answers, each failed on its own below. */
const READS = [...new Set([...configuredGets.keys(), "/api/updater/dev-credential"])].filter(k => k.startsWith("/api/")).sort();

const onGemini = (k: string): Answer | undefined => {
  if (held.channel !== "key-2") return undefined;
  const base = configuredGets.get(k)?.body as Record<string, unknown>;
  if (k === "/api/settings") return { status: 200, body: { ...base, provider: "gemini", proModel: "gemini-pro-x", flashModel: "gemini-flash-x" } };
  if (k === "/api/keys") return { status: 200, body: { ...base, active: "key-2" } };
  if (k === "/api/models") {
    return {
      status: 200,
      body: {
        available: true,
        models: [
          { id: "gemini-pro-x", displayName: "Gemini Pro X", needsPaidKey: true },
          { id: "gemini-flash-x", displayName: "Gemini Flash X", verification: "verified" },
        ],
        probeSlot: "gemini:paid",
        probedAt: null,
      },
    };
  }
  return undefined;
};
const configured = (k: string): Answer | undefined =>
  onGemini(k) ??
  (k === "/api/updater/dev-credential"
    ? { status: 200, body: held.devCredential ? { present: true, setAt: WHEN } : { present: false } }
    : configuredGets.get(k));
const WORLDS: World[] = [
  { name: "recorded", get: k => recordedGets.get(k), write: succeed },
  { name: "configured", get: configured, write: succeed },
  { name: "configured, writes refused", get: configured, write: refuse },
  // Its model list is unavailable, with a reason, so the provider card's
  // "couldn't load" line (and its retry) is drawn for a set-up install.
  {
    name: "configured, writes refused without a reason",
    get: k => (k === "/api/models" ? { status: 200, body: { available: false, reason: "Reason-Alpha" } } : configured(k)),
    write: refuseSilently,
  },
  { name: "configured, server error", get: configured, write: breakDown },
  { name: "configured, writes cannot connect", get: configured, write: () => "reject" },
  // A list read that fails stops the dashboard (see "one read fails"), so
  // here every read fails but those, or nothing else would be reached.
  { name: "configured, reads fail", get: k => (stops(k) ? configured(k) : readFails()), write: succeed, declines: true },
  // Each view is drawn from good answers, then its reads fail while its
  // buttons are pressed: what a card does when a read that worked stops
  // working (keeps the last answer, or empties).
  { name: "configured, reads fail once a view is drawn", get: k => (held.drawn && !stops(k) ? readFails() : configured(k)), write: succeed },
  { name: "configured, vault read in the browser", get: k => (k === "/api/obsidian/status" ? readInBrowser(true) : configured(k)), write: succeed },
  { name: "configured, vault read in the browser before a restart", get: k => (k === "/api/obsidian/status" ? readInBrowser(false) : configured(k)), write: succeed, short: true },
  { name: "configured, reads fail without JSON", get: breakDown, write: succeed },
  { name: "offline", get: () => undefined, write: () => ({ status: 0, body: null }), offline: true },
  // Each read failing alone, everything else configured: the message a
  // card shows when only its own read fails, and which reads stop it all.
  ...READS.map(
    (r): World => ({ name: `one read fails: ${r}`, get: k => (k === r ? readFails() : configured(k)), write: succeed, short: true, stops: stops(r) && !IN_SUB_TABS.includes(r) }),
  ),
  // ...and answering a page that is not JSON, which a card's catch handles.
  ...READS.map((r): World => ({ name: `one read fails without JSON: ${r}`, get: k => (k === r ? breakDown() : configured(k)), write: succeed, short: true })),
];

// ── the fake network ─────────────────────────────────────────────────────

const PAGE = "http://127.0.0.1:3000";
type Req = { method: string; url: string; headers?: string[]; body?: string };
let world: World = WORLDS[0];
let log: Req[] = [];

/** A body as text; a form as its field names, and file names where a field holds a file. */
function bodyText(body: unknown): string {
  if (typeof body === "string") return body;
  if (body instanceof FormData) {
    return `<FormData ${[...body].map(([k, v]) => (typeof v === "string" ? `${k}=${v}` : `${k}=file:${(v as File).name}`)).join(" ")}>`;
  }
  return `<${Object.prototype.toString.call(body)}>`;
}

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const req = input instanceof Request ? input : null;
  const url = new URL(req ? req.url : String(input), PAGE);
  const method = (init?.method ?? req?.method ?? "GET").toUpperCase();
  const headers = new Headers(init?.headers ?? req?.headers);
  const rawBody = init?.body ?? (req && method !== "GET" ? await req.clone().text() : undefined);
  const key = url.origin === PAGE ? url.pathname + url.search : url.href;
  const entry: Req = { method, url: key };
  // Every header, lower-cased and sorted: a refactor that adds one shows.
  const sent = [...headers].map(([k, v]) => `${k.toLowerCase()}: ${v}`).sort();
  if (sent.length) entry.headers = sent;
  if (rawBody != null) entry.body = bodyText(rawBody);
  for (const [k, v] of Object.entries(init ?? {})) if (!["method", "headers", "body", "signal"].includes(k)) entry.method += ` ${k}=${String(v)}`;
  // A request that can be cancelled (a timeout, a stop button) says so.
  if (init?.signal) entry.method += " signal";
  log.push(entry);
  // Answered on the next (fake) tick, not at once, so a press can see the
  // page while its request is in flight ("Saving…", a disabled button).
  await new Promise(r => setTimeout(r, 0));

  if (world.offline) throw new TypeError("Failed to fetch");
  const hit = method === "GET" ? world.get(key) : world.write(`${method} ${key}`, entry.body);
  if (hit === "reject") throw new TypeError("Failed to fetch");
  const answer = hit ?? { status: 404, body: { error: "not recorded" } };
  const text = answer.text ?? JSON.stringify(answer.body);
  const type = answer.type ?? "application/json";
  return new Response(text, { status: answer.status, headers: { "content-type": type } });
}

// ── reading the page ─────────────────────────────────────────────────────

let container: HTMLDivElement;
let consoleLines: string[] = [];

/** The markup a person would see, one element per line. React's generated ids
 *  differ per mount; a select's choice is a property, so it is added. */
function screen(): string {
  for (const s of container.querySelectorAll("select")) s.setAttribute("data-value", s.value);
  for (const i of container.querySelectorAll<HTMLInputElement>("input")) {
    if (i.type === "checkbox" || i.type === "radio") i.setAttribute("data-checked", String(i.checked));
    else i.setAttribute("data-value", i.value);
  }
  for (const t of container.querySelectorAll("textarea")) t.setAttribute("data-value", t.value);
  // What the dashboard sets on the page itself (a "thinking" flag) shows too.
  const html = [...document.documentElement.attributes].map(a => `${a.name}="${a.value}"`).sort().join(" ");
  // A class list written over several lines in a source file carries that file's
  // line endings into the page (a Windows checkout has CRLF); a person sees
  // the same page either way, so the screen is read with LF.
  return `<html ${html}>\n` + container.innerHTML.replace(/\r\n/g, "\n").replace(/«[^»"]*»/g, "«id»").replace(/></g, ">\n<");
}
const textDigest = () => digest(container.textContent ?? "");
const digest = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const labelOf = (b: Element) => (b.getAttribute("aria-label") || b.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60);
// A <details> summary opens what it holds the way a button does.
const allButtons = () => [...container.querySelectorAll<HTMLButtonElement>("button, summary")];
const buttons = () => allButtons().filter(b => !b.disabled);

/** Let every answer arrive and every effect it starts run. Time does not move. */
async function settle(): Promise<void> {
  for (let i = 0; i < 15; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
}
/** Move the clock, letting timers due in that span fire in order. */
async function wait(ms: number): Promise<void> {
  await act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  await settle();
}

function take(): { requests: Req[]; console: string[] } {
  const out = { requests: log, console: consoleLines };
  log = [];
  consoleLines = [];
  return out;
}

/** Pick a dropdown option the way React hears it. */
function choose(el: HTMLSelectElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Type into a field the way React hears it. */
function type(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Move a slider the way React hears it. */
function slide(el: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

const TOP_TABS = ["Home", "Lore", "Settings", "Help"];
/** More presses than this in one view means the walk is going round in circles. */
const MAX_PRESSES = 250;
const topTabs = () =>
  [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].filter(b => TOP_TABS.includes(b.textContent?.trim() ?? ""));
const isTopTab = (b: Element) => topTabs().includes(b as HTMLButtonElement);
const currentView = () => topTabs().find(b => b.getAttribute("aria-selected") === "true")?.textContent?.trim();

async function openView(label: string): Promise<void> {
  const tab = topTabs().find(b => b.textContent?.trim() === label);
  if (!tab) throw new Error(`no ${label} tab`);
  await act(async () => tab.click());
  await settle();
}

/** Each button on the page named by its label, the start of the text
 *  around it, and its place among buttons with that name: "Use #2" is the
 *  third "Use", and the "Edit" beside a lore gap is not the "Edit" beside a
 *  ruling. */
function named<T extends Element>(list: T[]): Array<[string, T]> {
  const seen = new Map<string, number>();
  return list.map(b => {
    const around = (b.parentElement?.parentElement?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
    // A field has no text of its own: its type and placeholder name it.
    const field = b instanceof HTMLInputElement || b instanceof HTMLTextAreaElement ? `${b.type} ${b.placeholder || b.name}`.trim() : "";
    const label = `${labelOf(b) || field} [${around}]`;
    const k = seen.get(label) ?? 0;
    seen.set(label, k + 1);
    return [`${label} #${k}`, b];
  });
}

// ── the journey ──────────────────────────────────────────────────────────

type Golden = { pages: Record<string, string>; worlds: Record<string, Record<string, unknown>> };
const recorded: Golden = { pages: {}, worlds: {} };
const expected: Golden = {
  worlds: fs.existsSync(WORLDS_FILE) ? JSON.parse(fs.readFileSync(WORLDS_FILE, "utf8")) : {},
  pages: Object.fromEntries(
    (fs.existsSync(PAGES_DIR) ? fs.readdirSync(PAGES_DIR) : []).map(f => [f.replace(/\.html$/, ""), fs.readFileSync(path.join(PAGES_DIR, f), "utf8")]),
  ),
};
const updating = process.env.UPDATE_GOLDEN === "1";
/** Every screen a step saw this run, by digest, so a failure can be read. */
const seenPages = new Map<string, string>();

/** A screen as a digest; the whole page is kept once, under its digest, for
 *  the screens a person lands on (first paint, boot, each view). */
function page(keep = false): string {
  const html = screen();
  const d = digest(html);
  seenPages.set(d, html);
  if (keep) recorded.pages[d] = html;
  return d;
}

async function journey(root: Root, out: Record<string, unknown>): Promise<void> {
  // Every empty text field gets a numbered value, so a form a press opens is
  // filled before the next press submits it; then a second passes, so a
  // check the typing starts (a debounced token check) has answered.
  let n = 0;
  const fill = async (): Promise<void> => {
    let typed = 0;
    for (const field of container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")) {
      const t = (field as HTMLInputElement).type;
      // A search box is left empty: filled, it would hide what it searches.
      const search = t === "search" || /^search/i.test(field.placeholder);
      if (field.value === "" && !field.disabled && !search && !["checkbox", "radio", "file", "range", "hidden"].includes(t)) {
        await act(async () => type(field, t === "number" ? String(++n) : `Value-${++n}`));
        typed++;
      }
    }
    if (typed) await wait(1000);
  };

  const { default: App } = await import("../App");
  await act(async () => root.render(<App />));
  out["first paint"] = { page: page(!world.short) };
  await settle();
  out["boot"] = { ...take(), page: page(!world.short) };

  for (const view of TOP_TABS) {
    if (view !== "Home") {
      held.drawn = false;
      await openView(view);
    }
    out[view] = { ...take(), page: page(!world.short) };
    held.drawn = true;
    if (world.short) continue;
    await fill();
    await settle();
    out[`${view}: fields filled`] = { ...take(), page: page() };

    // Every button in the view, each pressed once, in page order: before
    // each press, back to this view if the last press left it, fill any new
    // empty field, then press the lowest button on the page not pressed yet.
    // A button is known by its label, tab panel and place among buttons with
    // that name, so a press that adds or removes buttons skips nothing. A
    // button a press reveals (a form's, a dialog's) is pressed straight
    // after it.
    const clicks: unknown[] = [];
    const pressed = new Set<string>();
    const seenDisabled = new Set<string>();
    const press = async (key: string, b: HTMLButtonElement): Promise<Array<[string, HTMLButtonElement]>> => {
      pressed.add(key);
      const before = new Set(allButtons());
      const fieldsBefore = new Set(container.querySelectorAll("input, textarea"));
      await act(async () => b.click());
      // The page while the press's requests are in flight.
      const during = page();
      await settle();
      // Two seconds in quarter-second steps; each time what the page says
      // changes, the step and a digest of its text are kept, so a shorter or
      // longer delay (a "saved" flash, a debounce) shows.
      const frames: string[] = [];
      let last = textDigest();
      for (let t = 250; t <= 2000; t += 250) {
        await wait(250);
        const now = textDigest();
        if (now !== last) frames.push(`${t}ms ${now}`);
        last = now;
      }
      clicks.push({ click: key, ...take(), during, ...(frames.length ? { frames } : {}), page: page() });
      // A field the press opened with text in it (an edit form) is changed,
      // so its save has something to save.
      for (const f of container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")) {
        if (!fieldsBefore.has(f) && f.value !== "" && f.type !== "checkbox" && f.type !== "radio" && f.type !== "range") {
          await act(async () => type(f, `${f.value} (edited)`));
        }
      }
      return named(allButtons()).filter(([, x]) => !before.has(x));
    };
    // Press, then press what that press revealed, and so on up to five
    // levels down: its saving action first, then the rest, then the buttons that
    // only dismiss (Cancel, Close), each of which takes the others away.
    const save = ([k]: [string, HTMLButtonElement]) => /^(save|submit|confirm|apply|add|create|connect)\b/i.test(k);
    // An icon-only button showing a cross (lucide's "x") dismisses too.
    const dismiss = ([k, b]: [string, HTMLButtonElement]) =>
      /^(cancel|close)\b/i.test(k) || (labelOf(b) === "" && b.querySelector("svg.lucide-x") !== null);
    const follow = async (key: string, b: HTMLButtonElement, depth: number): Promise<void> => {
      const shown = await press(key, b);
      if (depth >= 5) return;
      const revealed = [...shown.filter(save), ...shown.filter(x => !save(x) && !dismiss(x)), ...shown.filter(dismiss)];
      for (const [k, x] of revealed) {
        await fill();
        if (x.isConnected && !x.disabled && !isTopTab(x) && !pressed.has(k)) await follow(k, x, depth + 1);
      }
    };
    for (;;) {
      if (pressed.size > MAX_PRESSES) throw new Error(`${view}: more than ${MAX_PRESSES} presses; the walk is looping`);
      if (currentView() !== view) {
        await openView(view);
        clicks.push({ back: view, ...take() });
      }
      await fill();
      const list = named(allButtons()).filter(([, b]) => !isTopTab(b));
      for (const [k, b] of list) if (b.disabled) seenDisabled.add(k);
      // Bottom of the page first: what switches a page (its tabs, its
      // section buttons) sits above what it shows, and pressed first it would
      // hide buttons not pressed yet.
      // A dismiss button waits for the rest, as it would take them away.
      const ready = [...list].reverse().filter(([k, b]) => !b.disabled && !pressed.has(k));
      const next = ready.find(x => !dismiss(x)) ?? ready[0];
      if (!next) break;
      await follow(next[0], next[1], 0);
    }
    // Every choice in every dropdown, in page order, then back to the one
    // it started on: a dropdown is how a connection or a model is picked.
    const choices: unknown[] = [];
    for (const sel of [...container.querySelectorAll("select")]) {
      if (sel.disabled || !sel.isConnected) continue;
      const start = sel.value;
      const name = `${sel.getAttribute("aria-label") || sel.id.replace(/«[^»]*»/g, "") || "select"} [${(sel.parentElement?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 30)}]`;
      for (const value of [...[...sel.options].map(o => o.value).filter(v => v !== start), start]) {
        if (!sel.isConnected) break;
        const before = new Set(allButtons());
        await act(async () => choose(sel, value));
        const during = page();
        await settle();
        await wait(2000);
        choices.push({ choose: `${name} = ${value}`, ...take(), during, page: page() });
        // A choice can show buttons the walk has not met (a new provider's
        // "test which work"): press those, as the walk would have.
        for (const [k, b] of named(allButtons()).filter(([, x]) => !before.has(x))) {
          await fill();
          if (b.isConnected && !b.disabled && !isTopTab(b) && !pressed.has(k) && !dismiss([k, b])) {
            const at = clicks.length;
            await follow(k, b, 1);
            choices.push(...clicks.splice(at));
          }
        }
      }
    }
    // Every checkbox ticked and back, every radio chosen and the first
    // choice restored, every slider to each end and back: the switches a
    // dashboard refactor rewires, as the dropdowns are.
    const toggles: unknown[] = [];
    const controls = () => [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"], input[type="radio"], input[type="range"]')];
    const done = new Set<string>();
    for (;;) {
      if (done.size > MAX_PRESSES) throw new Error(`${view}: more than ${MAX_PRESSES} switches; the walk is looping`);
      const next = named(controls()).find(([k, el]) => !done.has(k) && !el.disabled);
      if (!next) break;
      const [k, el] = next;
      done.add(k);
      const steps: Array<[string, () => void]> = [];
      if (el.type === "range") {
        const start = el.value;
        for (const v of [el.min || "0", el.max || "100", start]) steps.push([`= ${v}`, () => slide(el, v)]);
      } else if (el.type === "checkbox") {
        steps.push(["ticked", () => el.click()], ["back", () => el.click()]);
      } else if (!el.checked) {
        const was = el.name ? container.querySelector<HTMLInputElement>(`input[type="radio"][name="${el.name}"]:checked`) : null;
        steps.push(["chosen", () => el.click()]);
        if (was) steps.push(["back", () => was.click()]);
      }
      for (const [what, step] of steps) {
        if (!el.isConnected) break;
        const before = new Set(allButtons());
        await act(async () => step());
        const during = page();
        await settle();
        await wait(2000);
        toggles.push({ toggle: `${k} ${what}`, ...take(), during, page: page() });
        for (const [bk, b] of named(allButtons()).filter(([, x]) => !before.has(x))) {
          await fill();
          if (b.isConnected && !b.disabled && !isTopTab(b) && !pressed.has(bk) && !dismiss([bk, b])) {
            const at = clicks.length;
            await follow(bk, b, 1);
            toggles.push(...clicks.splice(at));
          }
        }
      }
      if (currentView() !== view) await openView(view);
    }
    // Enter in every field, as a person confirming what they typed would.
    const enters: unknown[] = [];
    const fields = named([...container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")]);
    for (const [k, f] of fields) {
      if (!f.isConnected || f.disabled || ["checkbox", "radio", "range", "file", "hidden"].includes(f.type)) continue;
      await act(async () => void f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true })));
      await settle();
      await wait(2000);
      const got = take();
      if (got.requests.length || got.console.length) enters.push({ enter: k, ...got, page: page() });
      if (currentView() !== view) await openView(view);
    }
    out[`${view}: every button`] = clicks;
    out[`${view}: every dropdown choice`] = choices;
    out[`${view}: every switch and slider`] = toggles;
    out[`${view}: Enter in every field`] = enters;
    // Buttons seen but never enabled when their turn came.
    out[`${view}: never pressed`] = [...seenDisabled].filter(k => !pressed.has(k)).sort();
    out[`${view}: after the buttons`] = { page: page() };
  }

  if (world.short) return;
  // Two things no button press reaches. Five taps on the logo unlock
  // developer mode (its buttons are then walked on the Settings view)...
  const logo = container.querySelector<HTMLElement>('[title="KochiTusker"], [title^="Save your KochiTusker"]');
  if (logo) {
    await openView("Settings");
    for (let i = 0; i < 5; i++) await act(async () => logo.click());
    await settle();
    out["developer mode"] = { ...take(), page: page() };
    for (const [k, b] of named(buttons()).filter(([, x]) => !isTopTab(x) && /developer|switch to|authenticate|clear/i.test(labelOf(x)))) {
      await fill();
      if (!b.isConnected || b.disabled) continue;
      await act(async () => b.click());
      await settle();
      await wait(2000);
      (out["developer mode: buttons"] ??= [] as unknown[]) && (out["developer mode: buttons"] as unknown[]).push({ click: k, ...take(), page: page() });
    }
  }
  // ...and a lore file, chosen in the file picker.
  await openView("Lore");
  const picker = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (picker) {
    const file = new File(["# Place-Delta\n"], "place-delta.md", { type: "text/markdown" });
    Object.defineProperty(picker, "files", { value: [file], configurable: true });
    await act(async () => void picker.dispatchEvent(new Event("change", { bubbles: true })));
    await settle();
    await wait(2000);
    out["upload a lore file"] = { ...take(), page: page() };
  }

  // Each view once more: what a view remembers when it is left and
  // opened again (a Help page, a sub-tab, a form). Help's walk ends on its
  // first page, so it is left on another one first.
  await openView("Help");
  const about = named(buttons()).find(([, b]) => !isTopTab(b) && labelOf(b) === "About");
  if (about) {
    await act(async () => about[1].click());
    await settle();
    out["Help: left on About"] = { ...take(), page: page() };
  }
  for (const view of TOP_TABS) {
    await openView(view);
    out[`${view} again`] = { ...take(), page: page() };
  }

  await wait(5000);
  out["one poll interval"] = take();
  // What the dashboard keeps between visits (which sections were open).
  out["local storage"] = Object.fromEntries(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)]));
}

/** The top-level keys of the first `JSON.stringify({ ... })` in a call's
 *  text, or of a sendJson call's literal body; a spread or a body built
 *  elsewhere adds none. */
const SEND = /^sendJson\(\s*(?:"[^"]*"|`[^`]*`)\s*,\s*"([A-Z]+)"\s*,/;
function bodyKeys(source: string): string[] {
  // Comments go first: a comma inside one would split a key off its name.
  const call = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
  // A sendJson call's own body, not a JSON.stringify nested inside it.
  const at = SEND.test(call) ? new RegExp(`${SEND.source}\\s*\\{`).exec(call) : /JSON\.stringify\(\s*\{/.exec(call);
  if (!at) return [];
  const parts: string[] = [];
  let depth = 0;
  let quote = "";
  let cur = "";
  for (let i = at.index + at[0].length; i < call.length; i++) {
    const c = call[i];
    if (quote) {
      if (c === quote && call[i - 1] !== "\\") quote = "";
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) {
      if (depth-- === 0) break;
    } else if (c === "," && depth === 0) {
      parts.push(cur);
      cur = "";
      continue;
    }
    cur += c;
  }
  parts.push(cur);
  return parts
    .map(x => x.trim())
    .filter(x => x && !x.startsWith("..."))
    .map(x => /^["']?([\w$]+)["']?\s*(?::|$)/.exec(x)?.[1])
    .filter((k): k is string => !!k)
    .sort();
}

/** Each request the dashboard's source makes, as its method, a URL pattern
 *  and the keys of a literal JSON body, so the requests no journey reached
 *  are a list the test keeps, not a comment that drifts. Nine calls post to
 *  /api/settings; each is told apart by the fields it sends. */
type Site = { site: string; method: string; pattern: RegExp; keys: string[] };
function fetchSites(): Site[] {
  const sites: Site[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== "__golden__") walk(f);
      } else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
        const text = fs.readFileSync(f, "utf8");
        for (const m of text.matchAll(/(?:fetch|readJson|sendJson)\(\s*(?:"(\/api\/[^"]*)"|`(\/api\/(?:[^`$]|\$\{[^}]*\})*)`)/g)) {
          // The call's own text, to its closing bracket, holds its method.
          let depth = 0;
          let end = m.index!;
          for (; end < text.length; end++) {
            if (text[end] === "(") depth++;
            else if (text[end] === ")" && --depth === 0) break;
          }
          const call = text.slice(m.index!, end);
          const method = SEND.exec(call)?.[1] ?? /method:\s*"([A-Z]+)"/.exec(call)?.[1] ?? "GET";
          const site = (m[1] ?? m[2]).replace(/\$\{[^}]*\}/g, "*");
          const source = site.split("*").map(part => part.replace(/[.?+()[\]\\^$|{}]/g, "\\$&")).join("[^?]*");
          const keys = bodyKeys(call);
          const where = `${path.relative(ROOT, f).replace(/\\/g, "/")}:${text.slice(0, m.index!).split("\n").length}`;
          sites.push({ site: `${method} ${site}${keys.length ? ` {${keys.join(", ")}}` : ""} (${where})`, method, pattern: new RegExp(`^${source}(\\?.*)?$`), keys });
        }
      }
    }
  };
  walk(path.join(ROOT, "src"));
  return sites;
}

/** Every request a recording holds: its method, URL and body. */
function requestsIn(v: unknown, into: Req[]): Req[] {
  if (Array.isArray(v)) for (const x of v) requestsIn(x, into);
  else if (v && typeof v === "object") {
    const r = v as Req;
    if (typeof r.method === "string" && typeof r.url === "string") into.push({ method: r.method.split(" ")[0], url: r.url, body: r.body });
    else for (const x of Object.values(v)) requestsIn(x, into);
  }
  return into;
}
/** A JSON body's top-level keys, or none. */
function keysOf(body?: string): string[] {
  try {
    const v = JSON.parse(body ?? "");
    return v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v) : [];
  } catch {
    return [];
  }
}
/** As many request calls (fetch, readJson, sendJson) as src/ held when this was
 *  written. Fewer found means calls moved to a shape this scan cannot see,
 *  so the scan must learn that shape rather than pass on nothing. */
const SITE_FLOOR = 74;

/** Made somewhere in the dashboard, and no world's journey makes it. */
const NOT_REACHED: string[] = [];

afterAll(() => {
  if (!updating) return;
  if (!WORLDS.every(w => w.name in recorded.worlds)) throw new Error("refusing a partial re-record: run the whole file");
  fs.rmSync(PAGES_DIR, { recursive: true, force: true });
  fs.mkdirSync(PAGES_DIR, { recursive: true });
  for (const [d, html] of Object.entries(recorded.pages)) fs.writeFileSync(path.join(PAGES_DIR, `${d}.html`), `${html}\n`, "utf8");
  fs.writeFileSync(WORLDS_FILE, `${JSON.stringify(recorded.worlds, null, 2)}\n`, "utf8");
});

/** On a mismatch, the step's screens go to a scratch folder to compare
 *  (emptied at the start of each run, so it holds this run's only). */
const DUMP = path.join(os.tmpdir(), "tusks-dashboard-golden");
fs.rmSync(DUMP, { recursive: true, force: true });
function dumpPages(world: string, step: string, got: unknown, want: unknown): string {
  const dir = path.join(DUMP, `${world} - ${step}`.replace(/[^\w ,.-]+/g, "_"));
  fs.mkdirSync(dir, { recursive: true });
  for (const [side, v] of [["got", got], ["want", want]] as const) {
    const digests: string[] = JSON.stringify(v ?? null).match(/"page":"([0-9a-f]{16})"/g) ?? [];
    digests.forEach((m, i) => {
      const d = m.slice(8, 24);
      const html = side === "got" ? seenPages.get(d) : expected.pages[d];
      fs.writeFileSync(path.join(dir, `${side}-${i}-${d}.html`), html ?? "(only the digest is recorded for this screen)");
    });
  }
  return dir;
}

describe("dashboard, screen by screen and request by request", () => {
  it("records the same worlds as last time", () => {
    if (!updating) expect(Object.keys(expected.worlds)).toEqual(WORLDS.map(w => w.name));
  });

  // One world at a time, in order: each mounts its own App against its own
  // answers, with the clock starting from the same instant.
  for (const w of WORLDS) {
    it(`${w.name}`, async () => {
      vi.useFakeTimers({ now: NOW, toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
      MotionGlobalConfig.skipAnimations = true;
      vi.stubGlobal("fetch", fakeFetch);
      // The browser's folder window, chosen at once.
      Object.defineProperty(window, "showDirectoryPicker", { value: async () => FOLDER, configurable: true });
      // Each question is kept with the console lines, and answered.
      vi.stubGlobal("confirm", (q?: string) => (consoleLines.push(`confirm: ${String(q)}`), !w.declines));
      const copy = async (t: string) => void consoleLines.push(`clipboard: ${t}`);
      Object.defineProperty(navigator, "clipboard", { value: { writeText: copy }, configurable: true });
      vi.stubGlobal("open", (u?: unknown, t?: unknown) => (consoleLines.push(`open: ${String(u)} ${String(t)}`), null));
      // Every argument, an Error as its name and message.
      const capture = (...a: unknown[]) =>
        void consoleLines.push(a.map(x => (x instanceof Error ? `${x.name}: ${x.message}` : typeof x === "string" ? x : JSON.stringify(x))).join(" ").slice(0, 300));
      const err = vi.spyOn(console, "error").mockImplementation(capture);
      const warn = vi.spyOn(console, "warn").mockImplementation(capture);
      // A promise the dashboard leaves unhandled is part of what it does
      // (the surface toggles read every answer as JSON), so it is recorded
      // with the console lines rather than failing the run. Vitest's own
      // listeners come back afterwards. Node reports a rejection a tick
      // after it happens; every press settles for longer than that, so it
      // lands in the step that caused it.
      const theirs = process.listeners("unhandledRejection");
      process.removeAllListeners("unhandledRejection");
      const ours = (reason: unknown) => void consoleLines.push(`unhandled: ${String(reason).slice(0, 200)}`);
      process.on("unhandledRejection", ours);
      world = w;
      held.devCredential = false;
      held.channel = "key-1";
      held.drawn = false;
      log = [];
      consoleLines = [];
      container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      const out: Record<string, unknown> = {};
      recorded.worlds[w.name] = out;
      try {
        await journey(root, out);
      } catch (e) {
        // A render that throws takes the whole dashboard down (there is no
        // error boundary); that is what it does, so it is recorded as such.
        if (!(e instanceof Error) || /walk is looping|no \w+ tab/.test(e.message)) throw e;
        out["the dashboard stopped"] = { error: `${e.name}: ${e.message}`, ...take(), page: page() };
      } finally {
        act(() => root.unmount());
        container.remove();
        process.off("unhandledRejection", ours);
        for (const l of theirs) process.on("unhandledRejection", l);
        err.mockRestore();
        warn.mockRestore();
        vi.unstubAllGlobals();
        delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker;
        vi.useRealTimers();
        localStorage.clear();
      }
      // Stopping where it should not (or not where it should) fails a
      // re-record too, so a crash is never written down by accident.
      expect("the dashboard stopped" in out, `${w.name}: ${JSON.stringify(out["the dashboard stopped"] ?? null).slice(0, 200)}`).toBe(!!w.stops);
      if (!updating) {
        const got = recorded.worlds[w.name];
        const want = expected.worlds[w.name] ?? {};
        expect(Object.keys(got)).toEqual(Object.keys(want));
        for (const step of Object.keys(got)) {
          const same = JSON.stringify(got[step]) === JSON.stringify(want[step]);
          if (!same) expect(got[step], `${w.name} / ${step}: screens in ${dumpPages(w.name, step, got[step], want[step])}`).toEqual(want[step]);
        }
      }
    }, 300_000);
  }

  it("reaches every request the dashboard makes, bar the listed few", () => {
    const asked = requestsIn(updating ? recorded.worlds : expected.worlds, []);
    const sites = fetchSites();
    expect(sites.length).toBeGreaterThanOrEqual(SITE_FLOOR);
    const unreached = sites
      .filter(({ method, pattern, keys }) => !asked.some(r => r.method === method && pattern.test(r.url) && keys.every(k => keysOf(r.body).includes(k))))
      .map(s => s.site)
      .sort();
    expect(unreached).toEqual([...NOT_REACHED].sort());
  });
});
