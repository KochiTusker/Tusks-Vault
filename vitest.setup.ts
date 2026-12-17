// Test isolation: no suite may read, write, or even resolve a path into a
// real lore folder.
//
// The threat: `settings.json` at the repo root can name an Obsidian vault and
// the knowledge loader honours it, so a suite that exercises the loader would
// ingest real session documents and print their filenames to the console. A
// test run must never resolve, read or print a real lore path.
//
// Three redirects, set BEFORE any application module is imported (paths.ts
// resolves the lore directory once, at module load — after this file runs, and
// before any test file does). Then a hard assertion that they took effect,
// because a redirect that silently fails is worse than no redirect: the suite
// would go green while reading the real vault, which is exactly the state this
// file exists to make impossible.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll } from "vitest";

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "tusks-vault-test-"));
const loreDir = path.join(sandbox, "lore");
const configDir = path.join(sandbox, "config");
fs.mkdirSync(loreDir, { recursive: true });
fs.mkdirSync(configDir, { recursive: true });

// A settings file that points at NOTHING real: the folder source, inside the
// sandbox, with no Obsidian vault path at all. A suite that wants the Obsidian
// source sets it itself, to a directory it created.
const settingsFile = path.join(sandbox, "settings.json");
fs.writeFileSync(
  settingsFile,
  JSON.stringify({ loreSource: "folder", obsidianVaultPath: "", botPaused: false }, null, 2),
  "utf8"
);

process.env.TUSKS_VAULT_LORE_PATH = loreDir;
process.env.TUSKS_VAULT_CONFIG_DIR = configDir;
process.env.TUSKS_VAULT_SETTINGS_PATH = settingsFile;

// Belt and braces on the loader's own guard: even if a suite clears the
// variable above, the migration must not treat a fixture as somewhere to
// relocate the user's documents to.
process.env.NODE_ENV = process.env.NODE_ENV || "test";

// The sandbox root, so the isolation suite can assert the redirects actually
// took effect. That check deliberately lives in a TEST rather than here: this
// file runs before every test file, and importing an application module from
// it primes the module registry — which silently defeats any suite that mocks
// the same module (context-requirement.test.ts mocks platform/paths, and its
// vault tests all failed while this file imported it).
process.env.TUSKS_VAULT_TEST_SANDBOX = sandbox;

afterAll(() => {
  try {
    fs.rmSync(sandbox, { recursive: true, force: true });
  } catch {
    /* best effort — it is a temp directory */
  }
});
