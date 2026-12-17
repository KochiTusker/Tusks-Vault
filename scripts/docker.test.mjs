// The container image is built from a real checkout, and a real checkout holds
// personal state beside the code: keys, the Discord token, settings naming the
// operator's folders, a campaign in Lore/. An image is copied, cached and
// pushed to registries, so what the build may read is a contract, not a
// preference. These tests pin it, and pin the two promises the image makes:
// it runs the same code as `npm start`, and it differs only through
// environment variables that say WHERE state lives, never how Vault answers.

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// CRLF normalised: a Windows checkout may hold either line ending.
const read = (name) => fs.readFileSync(path.join(REPO_ROOT, name), "utf-8").replace(/\r\n/g, "\n");

const rules = (text) =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));

const dockerfile = read("Dockerfile");
const dockerignore = rules(read(".dockerignore"));

// The final stage: what actually runs. The build stage may boot the server
// once, sandboxed, to fetch the embedding model; that boot is checked apart.
const runtimeStage = dockerfile.slice(dockerfile.lastIndexOf("\nFROM "));

describe(".dockerignore", () => {
  it("covers every .gitignore rule, so nothing git refuses to track can enter an image", () => {
    // A dot entry at the root is covered by `/.*`; an unanchored dot rule
    // (git matches it at any depth) needs its `**/` twin; a dot re-include
    // such as !.env.example is simply not needed. Everything else verbatim.
    const covered = (r) => {
      if (dockerignore.includes(r)) return true;
      if (/^!\/?\./.test(r)) return true;
      if (r.startsWith("/.")) return dockerignore.includes("/.*");
      if (r.startsWith(".")) return dockerignore.includes(`**/${r}`);
      return false;
    };
    expect(rules(read(".gitignore")).filter((r) => !covered(r))).toEqual([]);
  });

  // A public release strips .public-exclude itself, so a public clone has no
  // list to check against; the dev tree always does.
  const hasExcludeList = fs.existsSync(path.join(REPO_ROOT, ".public-exclude"));
  it.skipIf(!hasExcludeList)("holds no dev-only file, the same as a public release", () => {
    const missing = rules(read(".public-exclude"))
      .map((p) => "/" + p)
      .filter((p) => !dockerignore.includes(p) && !p.startsWith("/."));
    expect(missing).toEqual([]);
  });

  it("keeps every root dot-file out: version control, local secrets, tooling state", () => {
    expect(dockerignore).toContain("/.*");
    expect(dockerignore.filter((r) => r.startsWith("!/.") || r.startsWith("!."))).toEqual([]);
  });

  it("lets in only the placeholder README from Lore/", () => {
    // Anything else there is a user's campaign. Baked into an image, the
    // loader's ./Lore migration would carry it into the mounted lore folder.
    expect(dockerignore).toContain("/Lore/*");
    expect(dockerignore).toContain("!/Lore/README.md");
    expect(dockerignore.filter((r) => r.startsWith("!"))).toEqual(["!/Lore/README.md"]);
  });

  it("leaves the test suites out: they hold made-up keys, emails and home folders", () => {
    // Fake but credential-shaped values in a shipped image read, to anyone
    // scanning it, exactly like leaked ones; and the app never loads them.
    for (const r of ["**/*.test.ts", "**/*.test.tsx", "**/*.test.mjs", "**/__golden__/", "/vitest.config.ts", "/vitest.setup.ts"]) {
      expect(dockerignore).toContain(r);
    }
  });
});

describe("Dockerfile", () => {
  it("bakes in no key, token or settings file", () => {
    for (const name of ["GEMINI_API_KEY", "OPENROUTER_API_KEY", "API_KEY", "DISCORD_TOKEN", "ANTHROPIC_API_KEY"]) {
      // Named only as an empty value on the sandboxed build-time boot.
      expect(runtimeStage).not.toContain(name);
    }
    expect(dockerfile).not.toMatch(/^\s*(COPY|ADD)\s+.*(\.env|settings\.json|keys\.enc|\.private-names)/m);
  });

  it("runs the same entry point as `npm start`", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.scripts.start).toBe("tsx server.ts");
    expect(runtimeStage).toContain('CMD ["node", "node_modules/tsx/dist/cli.mjs", "server.ts"]');
  });

  it("names no source file, so code can move between folders without breaking the build", () => {
    expect(dockerfile).not.toMatch(/\bsrc\//);
  });

  it("builds on one base image, pinned by digest, so every build runs the same Node", () => {
    expect(dockerfile).toMatch(/^ARG NODE_IMAGE=node:24-bookworm-slim@sha256:[0-9a-f]{64}$/m);
    const froms = dockerfile.split(/\r?\n/).filter((l) => /^FROM /.test(l));
    expect(froms.length).toBeGreaterThan(0);
    for (const from of froms) expect(from).toMatch(/^FROM \$\{NODE_IMAGE\}( AS \w+)?$/);
  });

  it("does not run as root", () => {
    expect(runtimeStage).toMatch(/^USER node$/m);
  });

  it("sets only where-things-live and how-to-listen variables, and the ones Claude Code needs", () => {
    // Every ENV instruction of the final stage, continuation lines joined.
    const envBlocks = [...runtimeStage.matchAll(/^ENV ((?:.*\\\n)*.*)$/gm)].map((m) => m[1]);
    const names = envBlocks.flatMap((b) => [...b.matchAll(/([A-Z_]+)=/g)].map((m) => m[1])).sort();
    expect(names).toEqual([
      // DISABLE_AUTOUPDATER: the user's own Claude Code stays on the tested version.
      "DISABLE_AUTOUPDATER",
      "HOME",
      "HOST",
      "NODE_ENV",
      "PATH",
      "PORT",
      // Settings' "Sign in to Claude Code" runs vault-fetch, which installs first.
      "TUSKS_CLI_FETCH",
      "TUSKS_VAULT_CONFIG_DIR",
      "TUSKS_VAULT_OPEN_BROWSER",
      "TUSKS_VAULT_SETTINGS_PATH",
      // The pin vault-fetch installs, from the Dockerfile's CLAUDE_CODE_VERSION.
      "VAULT_CLAUDE_CODE_VERSION",
    ]);
    // HOME is where the user's own Claude Code and login live: a volume, not
    // the image. PATH adds only that folder's bin.
    expect(runtimeStage).toMatch(/^ENV HOME=\/srv\/home\b/m);
    expect(runtimeStage).toMatch(/^ENV PATH=\$\{HOME\}\/.vault-cli\/bin:\$\{PATH\}$/m);
  });

  it("does not put Claude Code or a login in the image", () => {
    // Anthropic's terms forbid shipping it, and a login is the user's own.
    // vault-fetch downloads it into the user's volume at sign-in.
    expect(dockerfile).not.toMatch(/npm\s+(install|i)\b[^\n]*claude-code/);
    expect(dockerfile).not.toMatch(/\.credentials\.json|COPY[^\n]*\.claude\b/);
    expect(runtimeStage).toMatch(/^ARG CLAUDE_CODE_VERSION=\d+\.\d+\.\d+$/m);
    expect(runtimeStage).toContain("VAULT_CLAUDE_CODE_VERSION=${CLAUDE_CODE_VERSION}");
  });

  it("copies vault-fetch in as an executable, before dropping root", () => {
    const copy = runtimeStage.indexOf("COPY scripts/vault-fetch.sh /usr/local/bin/vault-fetch");
    expect(copy).toBeGreaterThan(0);
    expect(runtimeStage).toContain("chmod 755 /usr/local/bin/vault-fetch");
    expect(copy).toBeLessThan(runtimeStage.indexOf("\nUSER node"));
    expect(dockerignore).not.toContain("/scripts/vault-fetch.sh");
  });

  it("never overrides the lore path at run time", () => {
    // TUSKS_VAULT_LORE_PATH outranks the lore source in settings, an Obsidian
    // vault included. Set in the image, a container would answer from
    // different lore than the desktop with the same settings.json.
    expect(runtimeStage).not.toContain("TUSKS_VAULT_LORE_PATH");
  });

  it("puts the lore folder where a desktop install looks for a sibling Tusks-Lore", () => {
    expect(runtimeStage).toMatch(/^WORKDIR \/srv\/Tusks-Vault$/m);
    expect(runtimeStage).toContain('VOLUME ["/srv/config", "/srv/Tusks-Lore", "/srv/home"]');
  });

  it("keeps the build-time boot away from real lore", () => {
    // The loader moves ./Lore into an external lore folder on boot unless it
    // runs under a test runner. The warm-up boot points at a throwaway folder,
    // so it must say so.
    const build = dockerfile.slice(0, dockerfile.lastIndexOf("\nFROM "));
    const at = build.indexOf("tsx/dist/cli.mjs server.ts");
    expect(at).toBeGreaterThan(0);
    const boot = build.slice(build.lastIndexOf("RUN ", at), at);
    expect(boot).toContain("NODE_ENV=test");
    expect(boot).toContain("TUSKS_VAULT_SETTINGS_PATH=/tmp/");
    expect(boot).toContain("TUSKS_VAULT_CONFIG_DIR=/tmp/");
    expect(boot).toContain("TUSKS_VAULT_LORE_PATH=/tmp/");
  });
});

describe("compose.yaml (running the image on your own computer)", () => {
  const compose = read("compose.yaml");
  const live = compose.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");

  it("publishes the port on this computer's loopback only", () => {
    // The relay makes every request look like it came from this machine. That
    // is true only while nothing else can reach the port.
    const ports = [...live.matchAll(/^\s*-\s*"([^"]+):8080"\s*$/gm)].map((m) => m[1]);
    expect(ports.length).toBe(1);
    expect(ports[0].startsWith("127.0.0.1:")).toBe(true);
  });

  it("keeps Vault itself on loopback inside the container, behind the relay", () => {
    expect(live).toMatch(/^\s+HOST: 127\.0\.0\.1$/m);
    expect(live).toContain('command: ["node", "scripts/container-loopback.mjs"]');
  });

  it("pins the hostname, so stored keys survive a rebuild", () => {
    // The key store derives its key from the machine's name; a container's
    // name is random unless set.
    expect(live).toMatch(/^\s+hostname: \S+$/m);
  });

  it("keeps the user's Claude Code and login in a named volume, not the image", () => {
    expect(live).toMatch(/^\s+- tusks-vault-home:\/srv\/home$/m);
    expect(live).toMatch(/^volumes:\n(?:\s+\S+:\n)*\s+tusks-vault-home:$/m);
  });

  it("mounts the Obsidian vault read-only", () => {
    expect(live).toMatch(/:\/srv\/Obsidian:ro$/m);
  });

  it("never makes the relay the image's own command", () => {
    // A cloud deployment runs the image as built. With the relay there, every
    // request from the internet would count as "this machine".
    expect(dockerfile).not.toContain("container-loopback");
  });
});

describe("scripts/container-loopback.mjs", () => {
  it("refuses to start when Vault would listen beyond loopback", async () => {
    const { spawnSync } = await import("node:child_process");
    const r = spawnSync(process.execPath, [path.join(REPO_ROOT, "scripts", "container-loopback.mjs")], {
      env: { ...process.env, HOST: "0.0.0.0" },
      encoding: "utf-8",
      timeout: 10_000,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("HOST must be 127.0.0.1");
  });
});
