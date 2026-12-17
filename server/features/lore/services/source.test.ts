import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const settings = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("../../settings/index", async importOriginal => ({
  ...(await importOriginal<typeof import("../../settings/index")>()),
  getSettings: () => settings.value,
}));

const { activeLoreSource, readActiveSource } = await import("./source");

const vault = fs.mkdtempSync(path.join(os.tmpdir(), "tusks-source-"));
const file = path.join(vault, "note.md");
fs.writeFileSync(file, "x");
afterAll(() => fs.rmSync(vault, { recursive: true, force: true }));

let lorePath: string | undefined;
beforeEach(() => {
  lorePath = process.env.TUSKS_VAULT_LORE_PATH;
  delete process.env.TUSKS_VAULT_LORE_PATH;
});
afterEach(() => {
  if (lorePath === undefined) delete process.env.TUSKS_VAULT_LORE_PATH;
  else process.env.TUSKS_VAULT_LORE_PATH = lorePath;
});

describe("activeLoreSource", () => {
  it("is the vault when the Obsidian source is chosen and its folder exists", () => {
    settings.value = { loreSource: "obsidian", obsidianVaultPath: `  ${vault} ` };
    expect(activeLoreSource()).toEqual({ kind: "obsidian", vaultPath: vault });
  });

  it("falls back to the folder when the vault is unset, missing or a file", () => {
    for (const obsidianVaultPath of [undefined, " ", path.join(vault, "gone"), file]) {
      settings.value = { loreSource: "obsidian", obsidianVaultPath };
      expect(activeLoreSource()).toEqual({ kind: "folder" });
    }
  });

  it("is the folder when the folder source is chosen", () => {
    settings.value = { loreSource: "folder", obsidianVaultPath: vault };
    expect(activeLoreSource()).toEqual({ kind: "folder" });
  });

  it("is the folder whenever a lore path is pinned in the environment", () => {
    settings.value = { loreSource: "obsidian", obsidianVaultPath: vault };
    process.env.TUSKS_VAULT_LORE_PATH = vault;
    expect(activeLoreSource()).toEqual({ kind: "folder" });
    process.env.TUSKS_VAULT_LORE_PATH = "  ";
    expect(activeLoreSource()).toEqual({ kind: "obsidian", vaultPath: vault });
  });
});

describe("readActiveSource", () => {
  it("runs only the active source's reader", () => {
    const readers = { folder: vi.fn(() => "folder"), obsidian: vi.fn((p: string) => `vault ${p}`) };
    settings.value = { loreSource: "obsidian", obsidianVaultPath: vault };
    expect(readActiveSource(readers)).toBe(`vault ${vault}`);
    settings.value = {};
    expect(readActiveSource(readers)).toBe("folder");
    expect(readers.folder).toHaveBeenCalledTimes(1);
    expect(readers.obsidian).toHaveBeenCalledTimes(1);
  });
});
