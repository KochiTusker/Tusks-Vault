import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { KNOWLEDGE_DIR, LORE_ROOT_DIR, settingsPath } from "./paths";
import { getSettings } from "../features/settings/index";

// The suite must never resolve, read or print a real lore path.
//
// settings.json at the repo root can name an Obsidian vault and several suites
// exercise the knowledge loader, so without a redirect a test run would read
// real session documents and print their filenames to the console.
//
// vitest.setup.ts redirects the lore folder, the config dir and settings.json
// into a throwaway sandbox. These tests assert the redirect actually took —
// a redirect that silently fails is worse than none, because the suite goes
// green while reading real campaign data.
describe("test isolation — no suite may reach a real campaign", () => {
  const sandbox = process.env.TUSKS_VAULT_TEST_SANDBOX ?? "";

  it("has a sandbox at all", () => {
    expect(sandbox, "vitest.setup.ts did not run — setupFiles is not wired").toBeTruthy();
    expect(fs.existsSync(sandbox)).toBe(true);
  });

  it("resolves the lore directory inside the sandbox", () => {
    expect(path.resolve(KNOWLEDGE_DIR).startsWith(path.resolve(sandbox))).toBe(true);
    expect(path.resolve(LORE_ROOT_DIR).startsWith(path.resolve(sandbox))).toBe(true);
  });

  it("resolves settings.json inside the sandbox, not the repo root", () => {
    expect(path.resolve(settingsPath()).startsWith(path.resolve(sandbox))).toBe(true);
    expect(path.resolve(settingsPath())).not.toBe(path.resolve(process.cwd(), "settings.json"));
  });

  it("sees no Obsidian vault path at all", () => {
    // The single field that names a real campaign folder.
    expect(getSettings().obsidianVaultPath ?? "").toBe("");
    expect(getSettings().loreSource).toBe("folder");
  });

  it("keeps the config dir out of the platform location", () => {
    expect(path.resolve(process.env.TUSKS_VAULT_CONFIG_DIR ?? "").startsWith(path.resolve(sandbox))).toBe(true);
  });
});
