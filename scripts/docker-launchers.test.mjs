// Tests for docker/vault.sh, the one place the double-click launchers (and
// Linux users) get their commands from, and a parity check that vault.ps1 and
// the .bat and .command wrappers stay in step with it. docker, git, curl and
// the browser openers are stand-ins on PATH that log every call, so nothing
// starts a container and nothing is downloaded. The shell tests need a POSIX
// sh, so they skip on Windows; PowerShell cannot run here, so vault.ps1 is
// checked by reading it.

import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DOCKER_DIR = path.join(REPO, "docker");
const hasSh = process.platform !== "win32" && spawnSync("bash", ["-c", "true"]).status === 0;

// ---- Stand-ins -----------------------------------------------------------------
// Each logs "<name> <args>" plus the folder it ran in to $STUB_LOG.
const stub = (name, body) => `#!/bin/sh\nprintf '%s [%s]\\n' "${name} $*" "$(pwd)" >> "$STUB_LOG"\n${body}\n`;
const STUBS = {
  docker: stub(
    "docker",
    `case "$1" in
  info) [ -n "$STUB_DOCKER_DOWN" ] && { echo "Cannot connect to the Docker daemon" >&2; exit 1; }; exit 0 ;;
  compose)
    case "$2" in
      ps) [ -n "$STUB_RUNNING" ] && echo abc123; exit 0 ;;
      exec)
        case "$*" in *"command -v claude"*) [ -n "$STUB_CLAUDE" ] && exit 0; exit 1 ;; esac
        [ -n "$STUB_FAIL_EXEC" ] && exit 1
        exit 0 ;;
    esac ;;
esac
exit 0`,
  ),
  git: stub(
    "git",
    `case "$1" in
  status)
    case "$*" in
      *--untracked-files=no*) printf '%s' "$STUB_GIT_STATUS" | grep -v '^??' ;;
      *) printf '%s' "$STUB_GIT_STATUS" ;;
    esac ;;
esac
exit 0`,
  ),
  curl: stub("curl", "exit 0"),
  open: stub("open", "exit 0"),
  "xdg-open": stub("xdg-open", "exit 0"),
};

const roots = [];
afterAll(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});

/** A throwaway repo root holding the launcher, a compose.yaml and a bin/ of stubs. */
function sandbox({ git = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vault-launchers-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, "docker"));
  fs.copyFileSync(path.join(DOCKER_DIR, "vault.sh"), path.join(root, "docker", "vault.sh"));
  fs.writeFileSync(path.join(root, "compose.yaml"), "services: {}\n");
  if (git) fs.mkdirSync(path.join(root, ".git"));
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  for (const [name, body] of Object.entries(STUBS)) {
    fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 });
  }
  const log = path.join(root, "calls.log");
  fs.writeFileSync(log, "");
  return { root, bin, log };
}

/** Run vault.sh with only the stubs and the system tools it needs on PATH. */
function run(box, args, { env = {}, input = "", cwd, removeStubs = [] } = {}) {
  for (const n of removeStubs) fs.rmSync(path.join(box.bin, n), { force: true });
  const sysPath = ["/usr/bin", "/bin"].join(path.delimiter);
  const r = spawnSync("bash", [path.join(box.root, "docker", "vault.sh"), ...args], {
    cwd: cwd ?? box.root,
    input,
    encoding: "utf8",
    env: {
      PATH: `${box.bin}${path.delimiter}${sysPath}`,
      HOME: box.root,
      STUB_LOG: box.log,
      VAULT_PICKER: "typed",
      VAULT_START_TIMEOUT: "4",
      ...env,
    },
  });
  const calls = fs.readFileSync(box.log, "utf8").split("\n").filter(Boolean);
  return { status: r.status, out: r.stdout + r.stderr, calls };
}

const realRoot = (box) => fs.realpathSync(box.root);
const called = (calls, prefix) => calls.filter((c) => c.startsWith(prefix));

describe.skipIf(!hasSh)("vault.sh", () => {
  it("start builds from the repo root, waits for the address and opens it", () => {
    const box = sandbox();
    // Started from another folder on purpose: it must still run at the root.
    const r = run(box, ["start"], { cwd: os.tmpdir() });
    expect(r.status).toBe(0);
    const up = called(r.calls, "docker compose up -d --build");
    expect(up).toHaveLength(1);
    expect(up[0]).toContain(`[${realRoot(box)}]`);
    expect(called(r.calls, "curl")[0]).toContain("http://127.0.0.1:3000");
    expect(called(r.calls, "xdg-open").concat(called(r.calls, "open"))[0]).toContain("http://localhost:3000");
    expect(r.out).toContain("first build takes a few minutes");
  });

  it("start uses VAULT_PORT from .env", () => {
    const box = sandbox();
    fs.writeFileSync(path.join(box.root, ".env"), "GEMINI_API_KEY=abc\nVAULT_PORT=3456\n");
    const r = run(box, ["start"]);
    expect(r.status).toBe(0);
    expect(called(r.calls, "curl")[0]).toContain("http://127.0.0.1:3456");
    expect(r.out).toContain("http://localhost:3456");
    expect(r.out).not.toContain("abc");
  });

  it("start prints the address when there is no browser opener", () => {
    const box = sandbox();
    const r = run(box, ["start"], { removeStubs: ["xdg-open", "open"] });
    expect(r.status).toBe(0);
    expect(r.out).toContain("Open this address in your browser");
  });

  it("start with Docker not running says to start Docker and builds nothing", () => {
    const box = sandbox();
    const r = run(box, ["start"], { env: { STUB_DOCKER_DOWN: "1" } });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("Start Docker Desktop, then try again.");
    expect(called(r.calls, "docker compose up")).toEqual([]);
  });

  it("stop keeps everything: compose stop, never down", () => {
    const box = sandbox();
    const r = run(box, ["stop"]);
    expect(r.status).toBe(0);
    expect(called(r.calls, "docker compose stop")).toHaveLength(1);
    expect(r.calls.filter((c) => / down( |\[)/.test(c) || c.includes("volume"))).toEqual([]);
  });

  it("login-claude refuses when Vault is not running", () => {
    const box = sandbox();
    const r = run(box, ["login-claude"]);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("Start Tusk's Vault first.");
    expect(called(r.calls, "docker compose exec")).toEqual([]);
  });

  it("login-claude signs in inside the container when it is running", () => {
    const box = sandbox();
    const r = run(box, ["login-claude"], { env: { STUB_RUNNING: "1" } });
    expect(r.status).toBe(0);
    expect(called(r.calls, "docker compose exec -it vault vault-fetch login claude")).toHaveLength(1);
    expect(r.out).toContain("Then choose Claude Code in Vault's Settings.");
  });

  it("login-claude reports a sign-in that did not finish", () => {
    const box = sandbox();
    const r = run(box, ["login-claude"], { env: { STUB_RUNNING: "1", STUB_FAIL_EXEC: "1" } });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("The sign-in did not finish.");
  });

  it("update refuses when files that belong to Vault were edited, lists them and changes nothing", () => {
    const box = sandbox({ git: true });
    const r = run(box, ["update"], { env: { STUB_GIT_STATUS: " M server/index.ts\n?? notes.txt\n" } });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("server/index.ts");
    expect(r.out).not.toContain("notes.txt");
    expect(called(r.calls, "git pull")).toEqual([]);
    expect(called(r.calls, "docker compose up")).toEqual([]);
  });

  it("update is not blocked by files of the user's own that git does not track", () => {
    const box = sandbox({ git: true });
    const r = run(box, ["update"], { env: { STUB_GIT_STATUS: "?? notes.txt\n?? Thumbs.db\n" } });
    expect(r.status).toBe(0);
    expect(called(r.calls, "git status --porcelain --untracked-files=no")).toHaveLength(1);
    expect(called(r.calls, "git pull --ff-only")).toHaveLength(1);
  });

  it("update pulls fast-forward only, rebuilds, and refreshes Claude Code only when it is installed", () => {
    const box = sandbox({ git: true });
    const r = run(box, ["update"], { env: { STUB_CLAUDE: "1" } });
    expect(r.status).toBe(0);
    expect(called(r.calls, "git pull --ff-only")).toHaveLength(1);
    expect(called(r.calls, "docker compose up -d --build")).toHaveLength(1);
    expect(called(r.calls, "docker compose exec -T vault vault-fetch refresh")).toHaveLength(1);

    const plain = sandbox({ git: true });
    const r2 = run(plain, ["update"]);
    expect(r2.status).toBe(0);
    expect(called(r2.calls, "docker compose exec -T vault vault-fetch")).toEqual([]);
  });

  it("update treats a failed Claude Code refresh as a note, not a stop", () => {
    const box = sandbox({ git: true });
    const r = run(box, ["update"], { env: { STUB_CLAUDE: "1", STUB_FAIL_EXEC: "1" } });
    expect(r.status).toBe(0);
    expect(r.out).toContain("[note]");
  });

  it("update without a git checkout says to download the newest ZIP", () => {
    const box = sandbox();
    const r = run(box, ["update"]);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("ZIP");
    expect(called(r.calls, "docker compose up")).toEqual([]);
  });

  it("choose-folders rewrites LORE_DIR and OBSIDIAN_DIR and keeps every other byte", () => {
    const box = sandbox();
    const lore = path.join(box.root, "my lore");
    const vault = path.join(box.root, "vault");
    fs.mkdirSync(lore);
    fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
    const before = "# keys\r\nGEMINI_API_KEY=sk-test-123\r\nLORE_DIR=/old/place\r\nVAULT_PORT=3001\r\n\r\nOBSIDIAN_DIR=/old/vault\r\n  # indented comment\r\n";
    fs.writeFileSync(path.join(box.root, ".env"), before);

    const r = run(box, ["choose-folders"], { input: `${lore}\n${vault}\n` });
    expect(r.status).toBe(0);
    const after = fs.readFileSync(path.join(box.root, ".env"), "utf8");
    expect(after).toBe(
      "# keys\r\nGEMINI_API_KEY=sk-test-123\r\nVAULT_PORT=3001\r\n\r\n  # indented comment\r\n" +
        `LORE_DIR=${fs.realpathSync(lore)}\nOBSIDIAN_DIR=${fs.realpathSync(vault)}\n`,
    );
    expect(r.out).not.toContain("sk-test-123");
    expect(r.out).toContain("/srv/Obsidian");
    expect(r.out).toContain("read-only");
    expect(called(r.calls, "docker compose up")).toEqual([]);
  });

  it("choose-folders lets the Obsidian vault be skipped and leaves its line alone", () => {
    const box = sandbox();
    const lore = path.join(box.root, "lore");
    fs.mkdirSync(lore);
    fs.writeFileSync(path.join(box.root, ".env"), "OBSIDIAN_DIR=/keep/me\nNO_NEWLINE_AT_END=1");
    const r = run(box, ["choose-folders"], { input: `${lore}\n\n` });
    expect(r.status).toBe(0);
    const after = fs.readFileSync(path.join(box.root, ".env"), "utf8");
    expect(after).toBe(`OBSIDIAN_DIR=/keep/me\nNO_NEWLINE_AT_END=1\nLORE_DIR=${fs.realpathSync(lore)}\n`);
  });

  it("choose-folders quotes a folder whose name compose would misread, apostrophes included", () => {
    // Compose's .env reader: inside double quotes, a backslash escapes the
    // next character; unquoted, " #" starts a comment and "$" a substitution.
    const unquote = (v) => (v.startsWith('"') ? v.slice(1, -1).replace(/\\(.)/g, "$1") : v);
    for (const name of ["DM's Notes #2", "Tusk's $5 lore", 'say "hi" #1']) {
      const box = sandbox();
      const lore = path.join(box.root, name);
      fs.mkdirSync(lore);
      const r = run(box, ["choose-folders"], { input: `${lore}\n\n` });
      expect(r.status, name).toBe(0);
      const line = fs.readFileSync(path.join(box.root, ".env"), "utf8").trim();
      const value = line.slice("LORE_DIR=".length);
      expect(value.startsWith('"'), name).toBe(true);
      expect(unquote(value), name).toBe(fs.realpathSync(lore));
    }
  });

  it("choose-folders can be run again on a .env that holds only the lore folder", () => {
    const box = sandbox();
    const first = path.join(box.root, "first");
    const second = path.join(box.root, "second");
    fs.mkdirSync(first);
    fs.mkdirSync(second);
    expect(run(box, ["choose-folders"], { input: `${first}\n\n` }).status).toBe(0);
    const r = run(box, ["choose-folders"], { input: `${second}\n\n` });
    expect(r.status).toBe(0);
    expect(fs.readFileSync(path.join(box.root, ".env"), "utf8")).toBe(`LORE_DIR=${fs.realpathSync(second)}\n`);
  });

  it("choose-folders refuses a folder that does not exist and writes nothing", () => {
    const box = sandbox();
    const r = run(box, ["choose-folders"], { input: "/no/such/folder\n\n" });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("does not exist");
    expect(fs.existsSync(path.join(box.root, ".env"))).toBe(false);
  });

  it("choose-folders applies the change to a running Vault without a rebuild", () => {
    const box = sandbox();
    const lore = path.join(box.root, "lore");
    fs.mkdirSync(lore);
    const r = run(box, ["choose-folders"], { input: `${lore}\n\n`, env: { STUB_RUNNING: "1" } });
    expect(r.status).toBe(0);
    const up = called(r.calls, "docker compose up");
    expect(up).toHaveLength(1);
    expect(up[0]).toContain("docker compose up -d [");
  });

  it("prints usage for no command and for an unknown one", () => {
    const box = sandbox();
    expect(run(box, []).out).toContain("choose-folders");
    const bad = run(box, ["frobnicate"]);
    expect(bad.status).toBe(2);
    expect(bad.out).toContain("login-claude");
    expect(bad.calls).toEqual([]);
  });
});

// ---- Parity: the Windows script and the wrappers match the shell script ----------
describe("launcher parity", () => {
  const read = (f) => fs.readFileSync(path.join(DOCKER_DIR, f), "utf8").replace(/\r\n/g, "\n");
  const sh = read("vault.sh");
  const ps = read("vault.ps1");

  const shCommands = [...sh.slice(sh.lastIndexOf("case ${1:-} in")).matchAll(/^ {2}([a-z][a-z-]*)\)/gm)].map((m) => m[1]);
  const wrappers = fs.readdirSync(DOCKER_DIR).filter((f) => /\.(bat|command)$/.test(f));

  it("vault.sh has the small command set", () => {
    expect(shCommands.sort()).toEqual(["choose-folders", "login-claude", "start", "stop", "update"]);
  });

  it("every command in vault.sh is in vault.ps1's switch", () => {
    const psSwitch = ps.slice(ps.lastIndexOf("switch ($Command)"));
    for (const c of shCommands) expect(psSwitch, c).toContain(`"${c}"`);
  });

  it("every launcher file runs a command that exists", () => {
    expect(wrappers.sort()).toEqual([
      "Choose Folders.command",
      "Choose-Folders.bat",
      "Login Claude.command",
      "Login-Claude.bat",
      "Start Vault.command",
      "Start-Vault.bat",
      "Stop Vault.command",
      "Stop-Vault.bat",
      "Update Vault.command",
      "Update-Vault.bat",
    ]);
    for (const f of wrappers) {
      const text = read(f);
      const m = f.endsWith(".bat")
        ? text.match(/-File "%~dp0vault\.ps1" ([a-z-]+)\s*$/m)
        : text.match(/bash \.\/vault\.sh ([a-z-]+)\s*$/m);
      expect(m, `${f} must run vault.${f.endsWith(".bat") ? "ps1" : "sh"} with a command`).not.toBeNull();
      expect(shCommands, f).toContain(m[1]);
    }
  });

  it("pins the line endings each launcher needs", () => {
    const raw = (f) => fs.readFileSync(path.join(DOCKER_DIR, f), "utf8");
    for (const f of wrappers.filter((w) => w.endsWith(".command")).concat("vault.sh")) {
      expect(raw(f), f).not.toContain("\r");
      expect(raw(f).startsWith("#!"), f).toBe(true);
    }
    const attrs = fs.readFileSync(path.join(REPO, ".gitattributes"), "utf8");
    expect(attrs).toMatch(/^\*\.sh\s+text eol=lf/m);
    expect(attrs).toMatch(/^\*\.command\s+text eol=lf/m);
    expect(attrs).toMatch(/^\*\.bat\s+text eol=crlf/m);
    expect(attrs).toMatch(/^\*\.ps1\s+text eol=crlf/m);
  });

  it("never deletes volumes or data, in any launcher", () => {
    for (const f of fs.readdirSync(DOCKER_DIR)) {
      const text = read(f);
      expect(text, f).not.toMatch(/ down -v/);
      expect(text, f).not.toMatch(/ down\b/);
      expect(text, f).not.toMatch(/volume rm/);
      expect(text, f).not.toMatch(/\brm -rf\b/);
    }
  });

  it("is kept out of the image build context", () => {
    expect(fs.readFileSync(path.join(REPO, ".dockerignore"), "utf8")).toMatch(/^\/docker\/$/m);
  });
});
