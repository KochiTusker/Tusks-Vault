import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  VAULT_LAYOUT_FILENAME,
  hasSessionLogFolders,
  parseVaultLayout,
  readVaultLayout,
  roleOf,
  type VaultLayout,
} from "./vault-layout";
import { VAULT_EXCLUDE_DIRS, isExcludedByLayout, walkVaultNotes } from "./obsidian/walk";
import { LORE_ROOT_DIR } from "../../../platform/paths";
import { writeVaultMap } from "./obsidian/map";
import { findSessions } from "./sessions";
import type { LoreUnit } from "./units";
import { buildMappedVaultKnowledge, MAPPED_BODY_BUDGET, temporalSelection } from "./obsidian/source";
import type { VaultMap } from "./obsidian/map";

describe("parseVaultLayout", () => {
  it("reads a version 1 document", () => {
    expect(parseVaultLayout({
      version: 1,
      writtenBy: "tusks-tomes",
      builtAt: "2026-12-16T10:00:00.000Z",
      roles: { "05 - Sessions": "session-log", "_system": "exclude", "03 - People": "canon", "Rules": "reference" },
      coreNotes: ["00 - Campaign/Overview.md"],
    })).toEqual({
      roles: { "05 - Sessions": "session-log", "_system": "exclude", "03 - People": "canon", "Rules": "reference" },
      coreNotes: ["00 - Campaign/Overview.md"],
    });
  });

  it("treats a missing or other version, or no roles object, as no layout", () => {
    expect(parseVaultLayout({ roles: {} })).toBeNull();
    expect(parseVaultLayout({ version: 2, roles: {} })).toBeNull();
    expect(parseVaultLayout({ version: "1", roles: {} })).toBeNull();
    expect(parseVaultLayout({ version: 1 })).toBeNull();
    expect(parseVaultLayout({ version: 1, roles: [] })).toBeNull();
    expect(parseVaultLayout(null)).toBeNull();
    expect(parseVaultLayout([])).toBeNull();
    expect(parseVaultLayout("{}")).toBeNull();
  });

  it("drops a bad entry and keeps the rest", () => {
    const layout = parseVaultLayout({
      version: 1,
      roles: {
        "Kept": "exclude",
        "Unknown role": "secret",
        "Not a string": 3,
        "../Outside": "exclude",
        "/Absolute": "exclude",
        "Trailing/": "exclude",
        "Back\\slash": "exclude",
        "A/./B": "exclude",
        [`${"x".repeat(161)}`]: "exclude",
      },
      coreNotes: ["Fine.md", "../Escape.md", 7],
    });
    expect(layout).toEqual({ roles: { Kept: "exclude" }, coreNotes: ["Fine.md"] });
  });

  it("keeps at most 200 roles and 50 core notes", () => {
    const roles = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`F${i}`, "canon"]));
    const coreNotes = Array.from({ length: 70 }, (_, i) => `N${i}.md`);
    const layout = parseVaultLayout({ version: 1, roles, coreNotes })!;
    expect(Object.keys(layout.roles)).toHaveLength(200);
    expect(layout.coreNotes).toHaveLength(50);
  });

  it("gives no core notes when the field is absent", () => {
    expect(parseVaultLayout({ version: 1, roles: {} })).toEqual({ roles: {}, coreNotes: [] });
  });
});

describe("readVaultLayout", () => {
  let lore: string;
  beforeEach(() => { lore = fs.mkdtempSync(path.join(os.tmpdir(), "tusks-vault-layout-")); });
  afterEach(() => { fs.rmSync(lore, { recursive: true, force: true }); });

  it("is null with no file", () => {
    expect(readVaultLayout(lore)).toBeNull();
  });

  it("is null for a file that is not JSON", () => {
    fs.writeFileSync(path.join(lore, VAULT_LAYOUT_FILENAME), "{ half-written");
    expect(readVaultLayout(lore)).toBeNull();
  });

  it("reads the file at the root of the lore folder", () => {
    fs.writeFileSync(path.join(lore, VAULT_LAYOUT_FILENAME), JSON.stringify({ version: 1, roles: { Logs: "session-log" } }));
    expect(readVaultLayout(lore)).toEqual({ roles: { Logs: "session-log" }, coreNotes: [] });
  });
});

describe("roleOf", () => {
  const layout: VaultLayout = {
    roles: { "World": "canon", "World/Drafts": "exclude", "Wor": "reference" },
    coreNotes: [],
  };

  it("covers a folder and everything under it", () => {
    expect(roleOf(layout, "World")).toBe("canon");
    expect(roleOf(layout, "World/Places/Port.md")).toBe("canon");
  });

  it("lets the longer key win", () => {
    expect(roleOf(layout, "World/Drafts/Idea.md")).toBe("exclude");
  });

  it("matches whole segments only", () => {
    expect(roleOf(layout, "Worlds/Other.md")).toBeUndefined();
    expect(roleOf(layout, "Wor/Note.md")).toBe("reference");
  });

  it("knows when the layout names a session-log folder", () => {
    expect(hasSessionLogFolders(layout)).toBe(false);
    expect(hasSessionLogFolders({ roles: { Logs: "session-log" }, coreNotes: [] })).toBe(true);
  });
});

// A vault laid out with numbered top folders, the usual Obsidian scaffolding,
// and every folder today's hardcoded list skips.
describe("walkVaultNotes with a vault layout", () => {
  let vault: string;
  // `Templates/` and `templates/` are two folders on a case-sensitive disk and
  // one on a case-insensitive disk (Windows, macOS), where the second note
  // lands in the folder the first created, under that folder's casing.
  let caseInsensitive = false;
  const lowerTemplatesNote = () => (caseInsensitive ? "Templates/Place.md" : "templates/Place.md");
  const NOTES = [
    "00 - Campaign/Overview.md",
    "03 - People/PC-Alpha.md",
    "05 - Sessions/Session 01.md",
    "05 - Sessions/Session 02.md",
    "13 - Planning/Session Zero ideas.md",
    "_system/Index.md",
    "Templates/NPC.md",
    "templates/Place.md",
    "_MOCs/People.md",
    ".obsidian/workspace.md",
    ".trash/Old.md",
    "graphify-out/GRAPH.md",
  ];

  beforeEach(() => {
    vault = fs.mkdtempSync(path.join(os.tmpdir(), "tusks-vault-layout-walk-"));
    fs.mkdirSync(path.join(vault, "CaseProbe"));
    caseInsensitive = fs.existsSync(path.join(vault, "caseprobe"));
    fs.rmdirSync(path.join(vault, "CaseProbe"));
    for (const rel of NOTES) {
      fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
      fs.writeFileSync(path.join(vault, rel), `# ${rel}\n`);
    }
  });
  afterEach(() => { fs.rmSync(vault, { recursive: true, force: true }); });

  const rels = (layout: VaultLayout | null) => walkVaultNotes(vault, layout).map(n => n.relPath);

  it("selects exactly the notes it selects today when the layout says what the list says", () => {
    const today = rels(null);
    const asLayout: VaultLayout = {
      roles: Object.fromEntries(VAULT_EXCLUDE_DIRS.map(d => [d, "exclude"])),
      coreNotes: [],
    };
    expect(rels(asLayout)).toEqual(today);
    expect(today).toEqual([
      "00 - Campaign/Overview.md",
      "03 - People/PC-Alpha.md",
      "05 - Sessions/Session 01.md",
      "05 - Sessions/Session 02.md",
      "13 - Planning/Session Zero ideas.md",
    ]);
  });

  it("lets the layout's exclude folders replace the hardcoded ones", () => {
    const layout: VaultLayout = { roles: { "13 - Planning": "exclude", "05 - Sessions": "session-log" }, coreNotes: [] };
    expect(rels(layout)).toEqual([
      "_MOCs/People.md",
      "_system/Index.md",
      "00 - Campaign/Overview.md",
      "03 - People/PC-Alpha.md",
      "05 - Sessions/Session 01.md",
      "05 - Sessions/Session 02.md",
      "Templates/NPC.md",
      lowerTemplatesNote(),
    ]);
  });

  it("keeps the fixed list when the layout names no exclude folder", () => {
    expect(rels({ roles: {}, coreNotes: [] })).toEqual(rels(null));
    expect(rels({ roles: { "05 - Sessions": "session-log" }, coreNotes: [] })).toEqual(rels(null));
  });

  it("always skips Obsidian's own folders and tooling output", () => {
    const layout: VaultLayout = { roles: { ".obsidian": "canon", "graphify-out": "canon", ".trash": "canon" }, coreNotes: [] };
    const got = rels(layout);
    expect(got.some(r => r.startsWith(".obsidian/") || r.startsWith(".trash/") || r.startsWith("graphify-out/"))).toBe(false);
  });

  it("reads the layout from the lore folder by default, and none means today's list", () => {
    // The suite's lore folder holds no layout file, so the default is the fallback.
    expect(walkVaultNotes(vault).map(n => n.relPath)).toEqual(rels(null));
  });
});

describe("findSessions with session-log folders", () => {
  const unit = (file: string, type?: string): LoreUnit => ({
    id: file, title: path.basename(file, ".md"), file, start: 0, end: 0, type,
    aliases: [], relations: [], depth: 0, hash: file, chars: 1,
  });
  const UNITS = [
    unit("05 - Sessions/Session 01.md"),
    unit("05 - Sessions/Session 02.md"),
    unit("13 - Planning/Session 03 ideas.md"),
    unit("Journal/Night 4 2026-01-04.md", "session"),
  ];

  it("guesses by the word session without a predicate", () => {
    expect(findSessions(UNITS).map(s => s.file)).toEqual([
      "05 - Sessions/Session 01.md",
      "05 - Sessions/Session 02.md",
      "13 - Planning/Session 03 ideas.md",
      "Journal/Night 4 2026-01-04.md",
    ]);
  });

  it("takes only declared sessions and the session-log folders with one", () => {
    const layout: VaultLayout = { roles: { "05 - Sessions": "session-log" }, coreNotes: [] };
    const inLog = (file: string) => roleOf(layout, file) === "session-log";
    expect(findSessions(UNITS, inLog).map(s => s.file)).toEqual([
      "05 - Sessions/Session 01.md",
      "05 - Sessions/Session 02.md",
      "Journal/Night 4 2026-01-04.md",
    ]);
  });
});

describe("temporalSelection follows the layout's session-log folders", () => {
  const note = (relPath: string, type = "") => ({
    relPath, title: path.basename(relPath, ".md"), type, aliases: [], hash: relPath, sizeBytes: 1,
  });
  const map = {
    version: 1, vaultPath: "v", builtAt: "", model: null,
    notes: [
      note("05 - Sessions/Session 01.md"),
      note("05 - Sessions/Session 02.md"),
      note("13 - Planning/Session 09 ideas.md"),
    ],
  } as unknown as VaultMap;

  it("guesses by name with no layout, so the planning note reads as the last session", () => {
    expect(temporalSelection(map, "what happened last session", null)?.pinned).toEqual(["13 - Planning/Session 09 ideas.md"]);
  });

  it("counts only session-log folders with a layout", () => {
    const layout: VaultLayout = { roles: { "05 - Sessions": "session-log" }, coreNotes: [] };
    expect(temporalSelection(map, "what happened last session", layout)?.pinned).toEqual(["05 - Sessions/Session 02.md"]);
  });

  it("keeps the guess when the layout names no session-log folder", () => {
    const layout: VaultLayout = { roles: { "13 - Planning": "reference" }, coreNotes: [] };
    expect(temporalSelection(map, "what happened last session", layout)?.pinned).toEqual(["13 - Planning/Session 09 ideas.md"]);
  });

  it("reads the lore folder's layout by default, and there is none in the suite", () => {
    expect(temporalSelection(map, "what happened last session")?.pinned).toEqual(["13 - Planning/Session 09 ideas.md"]);
  });
});

describe("isExcludedByLayout", () => {
  const layout: VaultLayout = { roles: { Drafts: "exclude", "Drafts/Keep": "canon", "World/Old": "exclude" }, coreNotes: [] };

  it("says whether the walk would skip the note's folder", () => {
    expect(isExcludedByLayout("Drafts/Idea.md", layout)).toBe(true);
    expect(isExcludedByLayout("World/Old/Port.md", layout)).toBe(true);
    expect(isExcludedByLayout("World/Port.md", layout)).toBe(false);
    expect(isExcludedByLayout("Top.md", layout)).toBe(false);
  });

  it("treats an excluded folder's sub-folders as excluded, as the walk never enters it", () => {
    expect(isExcludedByLayout("Drafts/Keep/Note.md", layout)).toBe(true);
  });

  it("always skips tooling output, and excludes nothing when the layout decides no excludes", () => {
    expect(isExcludedByLayout("graphify-out/GRAPH.md", layout)).toBe(true);
    expect(isExcludedByLayout("Templates/NPC.md", { roles: { Logs: "session-log" }, coreNotes: [] })).toBe(false);
  });
});

// The real wiring: a layout file in the suite's lore folder, read by the
// default arguments the server uses.
describe("a layout file in the lore folder", () => {
  const file = path.join(LORE_ROOT_DIR, VAULT_LAYOUT_FILENAME);
  let vault: string;
  let configDir: string;
  let originalConfigDir: string | undefined;

  beforeEach(() => {
    vault = fs.mkdtempSync(path.join(os.tmpdir(), "tusks-vault-layout-file-"));
    configDir = fs.mkdtempSync(path.join(os.tmpdir(), "tusks-vault-layout-config-"));
    originalConfigDir = process.env.TUSKS_VAULT_CONFIG_DIR;
    process.env.TUSKS_VAULT_CONFIG_DIR = configDir;
    fs.writeFileSync(file, JSON.stringify({
      version: 1,
      roles: { Logs: "session-log", Drafts: "exclude" },
    }));
  });
  afterEach(() => {
    fs.rmSync(file, { force: true });
    if (originalConfigDir === undefined) delete process.env.TUSKS_VAULT_CONFIG_DIR;
    else process.env.TUSKS_VAULT_CONFIG_DIR = originalConfigDir;
    fs.rmSync(vault, { recursive: true, force: true });
    fs.rmSync(configDir, { recursive: true, force: true });
  });

  const write = (rel: string, body: string) => {
    fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
    fs.writeFileSync(path.join(vault, rel), body);
  };

  it("is what the walk follows by default", () => {
    write("Drafts/Session 09.md", "x");
    write("Templates/NPC.md", "x");
    write("Logs/Session 01.md", "x");
    expect(walkVaultNotes(vault).map(n => n.relPath)).toEqual(["Logs/Session 01.md", "Templates/NPC.md"]);
  });

  it("is what session detection follows by default", () => {
    const map = {
      version: 1, vaultPath: vault, builtAt: "", model: null,
      notes: ["Logs/Session 01.md", "Planning/Session 09.md"].map(relPath => ({
        relPath, title: path.basename(relPath, ".md"), aliases: [], hash: relPath, sizeBytes: 1,
      })),
    } as unknown as VaultMap;
    expect(temporalSelection(map, "what happened last session")?.pinned).toEqual(["Logs/Session 01.md"]);
  });

  it("keeps a map built before the layout changed from offering a note it now excludes", async () => {
    const padding = "Details of the evening, at length. ".repeat(40);
    const rels = [
      ...Array.from({ length: 120 }, (_, i) => `Logs/Session ${String(i + 1).padStart(3, "0")}.md`),
      "Drafts/Session 999 plan.md",
    ];
    for (const rel of rels) write(rel, `Notes. ${padding}`);
    // The map was built when Drafts was still read: it lists the draft.
    writeVaultMap({
      version: 1, vaultPath: path.resolve(vault), builtAt: "", model: null,
      notes: rels.map(relPath => ({
        relPath, title: path.basename(relPath, ".md"), aliases: [], relations: "",
        summary: "An evening.", summarySource: "mechanical", sizeBytes: 1, hash: relPath,
      })),
    });
    expect(walkVaultNotes(vault).reduce((n, x) => n + x.sizeBytes, 0)).toBeGreaterThan(MAPPED_BODY_BUDGET);

    const bundle = await buildMappedVaultKnowledge(vault, "what happened last session");
    expect(bundle.stable).toContain("Logs/Session 120.md");
    expect(bundle.stable).not.toContain("Drafts/");
    expect(JSON.stringify(bundle)).not.toContain("Session 999");
  });
});
