// Tests for scripts/vault-fetch.sh: the tested version by default, the newest
// only when the user asks, and that choice surviving a restart until the
// tested version passes it. npm is replaced by a stub on PATH, so nothing is
// downloaded and no container starts. Needs a POSIX sh, so it skips on Windows.

import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FETCH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "vault-fetch.sh");
const hasSh = process.platform !== "win32" && spawnSync("sh", ["-c", "true"]).status === 0;

// A stand-in npm: `install … --prefix P pkg@V` writes P/bin/claude printing V;
// `view pkg version` prints $STUB_LATEST.
const NPM = `#!/bin/sh
[ -n "$STUB_FAIL" ] && [ "$1" = install ] && exit 1
case "$1" in
  view) echo "$STUB_LATEST" ;;
  install)
    prefix=""; spec=""
    while [ $# -gt 0 ]; do
      case "$1" in --prefix) prefix=$2; shift ;; @*) spec=$1 ;; esac
      shift
    done
    v=\${spec##*@}
    mkdir -p "$prefix/bin"
    printf '#!/bin/sh\\necho "%s (Claude Code)"\\n' "$v" > "$prefix/bin/claude"
    chmod +x "$prefix/bin/claude" ;;
  cache) ;;
esac
`;

const roots = [];
afterAll(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});

function world() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vault-fetch-"));
  roots.push(root);
  const bin = path.join(root, "stub-bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "npm"), NPM, { mode: 0o755 });
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  const run = (args, { tested = "2.1.330", latest = "2.2.0", fail = "" } = {}) =>
    spawnSync("sh", [FETCH, ...args], {
      encoding: "utf8",
      env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, VAULT_CLAUDE_CODE_VERSION: tested, STUB_LATEST: latest, STUB_FAIL: fail },
    });
  const version = () =>
    spawnSync(path.join(home, ".vault-cli", "bin", "claude"), ["--version"], { encoding: "utf8" }).stdout.split(" ")[0];
  return { home, run, version, chosen: () => fs.existsSync(path.join(home, ".vault-cli", "claude.newest")) };
}

describe.skipIf(!hasSh)("Claude Code in the container: tested by default, newest on request", () => {
  it("a failed download back to the tested version keeps the newest and the choice", () => {
    const w = world();
    expect(w.run(["newest", "claude"]).status).toBe(0);
    expect(w.version()).toBe("2.2.0");
    expect(w.run(["tested", "claude"], { fail: "1" }).status).not.toBe(0);
    expect(w.version()).toBe("2.2.0");
    expect(w.chosen()).toBe(true);
    expect(w.run(["install", "claude"], { tested: "2.3.0", fail: "1" }).status).not.toBe(0);
    expect(w.chosen()).toBe(true);
  });

  it("installs the tested version by default", () => {
    const w = world();
    expect(w.run(["install", "claude"]).status).toBe(0);
    expect(w.version()).toBe("2.1.330");
    expect(w.chosen()).toBe(false);
  });

  it("moves to the newest on request, and a restart keeps it", () => {
    const w = world();
    w.run(["install", "claude"]);
    const r = w.run(["newest", "claude"]);
    expect(r.status, r.stderr).toBe(0);
    expect(w.version()).toBe("2.2.0");
    expect(w.chosen()).toBe(true);
    // A sign-in (install) keeps the choice.
    expect(w.run(["install", "claude"]).status).toBe(0);
    expect(w.version()).toBe("2.2.0");
    expect(w.run(["status", "claude"]).stdout).toMatch(/installed: 2\.2\.0 {2}tested: 2\.1\.330 {2}\(newest, by your choice\)/);
  });

  it("goes back to the tested version on request", () => {
    const w = world();
    w.run(["newest", "claude"]);
    expect(w.run(["tested", "claude"]).status).toBe(0);
    expect(w.version()).toBe("2.1.330");
    expect(w.chosen()).toBe(false);
  });

  it("lets the tested version win once an update tests one newer than the choice", () => {
    const w = world();
    w.run(["newest", "claude"]);
    w.run(["install", "claude"], { tested: "2.3.0" });
    expect(w.version()).toBe("2.3.0");
    expect(w.chosen()).toBe(false);
  });

  it("never moves below the tested version, even when the registry says older", () => {
    const w = world();
    w.run(["newest", "claude"], { latest: "2.0.9" });
    expect(w.version()).toBe("2.1.330");
  });

  it("compares versions by number, not as text", () => {
    const w = world();
    w.run(["newest", "claude"], { tested: "2.1.9", latest: "2.1.10" });
    expect(w.version()).toBe("2.1.10");
    w.run(["install", "claude"], { tested: "2.1.9" });
    expect(w.version()).toBe("2.1.10");
  });

  it("downloads nothing on refresh until someone has signed in", () => {
    const w = world();
    expect(w.run(["refresh"]).status).toBe(0);
    expect(fs.existsSync(path.join(w.home, ".vault-cli"))).toBe(false);
    fs.mkdirSync(path.join(w.home, ".claude"));
    fs.writeFileSync(path.join(w.home, ".claude", ".credentials.json"), "{}");
    expect(w.run(["refresh"]).status).toBe(0);
    expect(w.version()).toBe("2.1.330");
  });

  it("refuses an unknown tool", () => {
    expect(world().run(["install", "codex"]).status).toBe(2);
  });
});
