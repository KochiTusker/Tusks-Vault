// list_sources names the lore source and its documents. Pinned per source,
// including the long-standing case where a chosen vault is missing on disk:
// the reply still says "obsidian" while the names come from the folder the
// reader fell back to.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PairedClient } from "./auth";

const state = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  source: { kind: "folder" } as { kind: "folder" } | { kind: "obsidian"; vaultPath: string },
  calls: [] as string[],
}));

vi.mock("../../settings/index", async importOriginal => ({
  ...(await importOriginal<typeof import("../../settings/index")>()),
  getSettings: () => (state.calls.push("settings"), state.settings),
  saveSettings: () => {
    throw new Error("list_sources must not save settings");
  },
}));
vi.mock("../../lore/index", async importOriginal => ({
  ...(await importOriginal<typeof import("../../lore/index")>()),
  activeLoreSource: () => (state.calls.push("source"), state.source),
  listKnowledgeFiles: () => [
    { name: "Folder-Note.md", size: 1, createdAt: new Date(0), indexed: true },
    { name: "portrait.png", size: 1, createdAt: new Date(0), indexed: false },
  ],
  getKnowledgeBundle: async () => ({
    stable: "\n[SOURCE DOCUMENT: Vault-Note.md]\nPC-Alpha.\n",
    perQuery: "",
    meta: { mode: "full", notesTotal: 1, notesIncluded: 1, bytesIncluded: 1 },
  }),
}));

const { findTool } = await import("./tools");
const ctx = { client: { surface: "mcp" } as PairedClient };
const list = async () => (await findTool("list_sources")!.handler({}, ctx))._meta?.["tusks-vault"];

beforeEach(() => {
  state.calls = [];
});

describe("list_sources", () => {
  it("lists the folder's readable files for the folder source", async () => {
    state.settings = {};
    state.source = { kind: "folder" };
    expect(await list()).toEqual({ source: "folder", documents: ["Folder-Note.md"] });
  });

  it("lists the vault's documents for a live vault", async () => {
    state.settings = { loreSource: "obsidian" };
    state.source = { kind: "obsidian", vaultPath: "/vault" };
    expect(await list()).toEqual({ source: "obsidian", documents: ["Vault-Note.md"] });
  });

  it("says obsidian but lists the folder when the chosen vault is missing", async () => {
    state.settings = { loreSource: "obsidian" };
    state.source = { kind: "folder" };
    expect(await list()).toEqual({ source: "obsidian", documents: ["Folder-Note.md"] });
  });

  it("reads the settings before it asks which source is active", async () => {
    state.settings = {};
    state.source = { kind: "folder" };
    await list();
    expect(state.calls.slice(0, 2)).toEqual(["settings", "source"]);
  });
});
