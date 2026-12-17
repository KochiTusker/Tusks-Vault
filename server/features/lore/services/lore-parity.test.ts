// Lore parity with Tusk's Tomes: how the two apps read the same lore folder
// and the same Obsidian vault. They share no code by design (separate repos,
// no dependency), so this records Tomes' side as data, read from its source at
// the commit named below, and pins Vault's BEHAVIOUR against it.
//
// It RECORDS the differences rather than fixing them; docs/dev/lore-parity.md
// says the same in words. A Vault change to any rule pinned here fails, so the
// record moves with the code. Closing a difference is a behaviour change, made
// on purpose. Nothing here notices Tomes moving: re-read its sources and move
// the commit when updating this file.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { KNOWLEDGE_DIR } from "../../../platform/paths";
import { splitFrontmatter } from "./frontmatter";
import { parseDeclaredEntities } from "./doc-frontmatter";
import {
  FORGED_VAULT_MARKER,
  MAX_WALK_DEPTH,
  MAX_WALK_FILES,
  NOT_LORE_MARKER,
  isPlaceholderFile,
  listKnowledgeFiles,
} from "./loader";
import { INGESTIBLE_EXTENSIONS } from "./read-document";
import { parseNote, resolveWikilinks } from "./obsidian/note";
import { MAX_VAULT_DEPTH, MAX_VAULT_NOTES, VAULT_EXCLUDE_DIRS, VAULT_EXCLUDE_FILES, walkVaultNotes } from "./obsidian/walk";

/** Tomes-Dev main at 3332c61 (2026-12-16). */
const TOMES = {
  folder: {
    // server/features/lore/services/documents.ts
    extensions: [".md", ".txt", ".pdf", ".docx"],
    // skips dot entries and the root tusks-lore.json; nothing else
    skipsFile: (name: string, atRoot: boolean) => name.startsWith(".") || (atRoot && name === "tusks-lore.json"),
    // writes .tusks-not-lore (library/services/libraryLocation.ts) but its walk never checks it
    honoursNotLoreMarker: false,
    limits: null,
  },
  vault: {
    // server/features/lore/services/obsidian/vaultAdapter.ts
    excludeDirs: ["_system", "Templates", ".obsidian", ".trash", "_MOCs", "13 - Planning", "14 - Ideas", "graphify-out"],
    excludeFiles: ["claude.md", "readme.md", "readme.txt", "license", "license.md", "contributing.md"],
    aliasKeys: ["aliases"],
    // obsidian/vaultKb.ts
    relationKeys: ["affiliations", "related", "patron", "allied-with", "enemies-with", "origin", "part-of"],
    limits: null,
  },
  // every fence (aliasIndex.ts, vaultAdapter.ts, vaultKb.ts, vaultStructure.ts,
  // buildKbConcat.ts) requires a line break after the closing ---
  fenceNeedsLineBreakAfterClose: true,
};

const sorted = (xs: Iterable<string>) => [...xs].sort();
const onlyIn = (a: Iterable<string>, b: Iterable<string>) => sorted([...a].filter(x => ![...b].includes(x)));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tusks-parity-"));
// KNOWLEDGE_DIR is the test sandbox (vitest.setup.ts), never a campaign.
const lore = path.join(KNOWLEDGE_DIR, "Parity-test");
afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(lore, { recursive: true, force: true });
});
function tree(root: string, files: string[]): void {
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), "x");
  }
}

describe("lore parity with Tomes — agreed", () => {
  it("a vault is read as .md notes only, with no dot-files or dot-folders", () => {
    const v = path.join(tmp, "agreed-vault");
    tree(v, ["A.md", "B.MD", "c.txt", ".hidden.md", ".dot/d.md", "Sub/e.md"]);
    expect(walkVaultNotes(v).map(n => n.relPath)).toEqual(["A.md", "B.MD", "Sub/e.md"]);
  });

  it("vault root scaffolding is skipped by name, any case, at any depth", () => {
    expect(sorted(VAULT_EXCLUDE_FILES)).toEqual(sorted(TOMES.vault.excludeFiles));
    const v = path.join(tmp, "scaffold-vault");
    tree(v, ["README.md", "Sub/Claude.MD", "Sub/LICENSE.md", "Kept.md"]);
    expect(walkVaultNotes(v).map(n => n.relPath)).toEqual(["Kept.md"]);
  });

  it("inline aliases in a vault note group on double quotes only, unquote each and drop empties", () => {
    expect(parseNote(`---\naliases: ["a, b", 'c, d', '', x]\n---\n`, "A.md").aliases).toEqual(["a, b", "'c", "d'", "x"]);
  });
});

describe("lore parity with Tomes — recorded differences", () => {
  // ── folder source ───────────────────────────────────────────────────────
  it("F1: Vault reads more file formats", () => {
    expect(onlyIn(INGESTIBLE_EXTENSIONS, TOMES.folder.extensions)).toEqual(
      sorted([".markdown", ".json", ".yaml", ".yml", ".csv", ".tsv", ".html", ".htm", ".rtf"]),
    );
    expect(onlyIn(TOMES.folder.extensions, INGESTIBLE_EXTENSIONS)).toEqual([]);
  });

  it("F2: Vault skips more files: underscore files, READMEs and Vault's own state, at any depth", () => {
    const names = ["_draft.md", "README.md", "glossary.json", "speakers.json", "tusks-vault.log", "lore_gaps.json",
      "clarifications.json", "clarifications.embeddings.json", "tusks-lore.json", ".hidden.md", "Kept.md"];
    expect(names.filter(n => isPlaceholderFile(n))).toEqual(names.filter(n => n !== "Kept.md"));
    expect(names.filter(n => TOMES.folder.skipsFile(n, true))).toEqual(["tusks-lore.json", ".hidden.md"]);
  });

  // (Vault also skips a `logs` folder at the lore root; the lore-read golden pins that.)
  it("F3: Vault skips a not-lore folder and a forged vault; Tomes reads both", () => {
    expect(TOMES.folder.honoursNotLoreMarker).toBe(false);
    tree(lore, ["Transcripts/s.md", `Transcripts/${NOT_LORE_MARKER}`, "Forged/n.md", `Forged/${FORGED_VAULT_MARKER}`, "Kept.md"]);
    expect(listKnowledgeFiles().map(f => f.name).filter(n => n.startsWith("Parity-test/"))).toEqual(["Parity-test/Kept.md"]);
  });

  it("F4: Vault caps a folder walk; Tomes has no cap", () => {
    expect([MAX_WALK_FILES, MAX_WALK_DEPTH, TOMES.folder.limits]).toEqual([5_000, 8, null]);
  });

  it("F5: in a folder document Vault groups inline lists on either quote, reads alias and block lists, drops empties and lowercases the type", () => {
    const fm = `entities:\n  - name: PC-Alpha\n    type: NPC\n    aliases: ['a, b', '']\n    alias:\n      - Grey`;
    expect(parseDeclaredEntities(fm)[0]).toMatchObject({ type: "npc", aliases: ["a, b", "Grey"] });
  });

  // ── vault source ────────────────────────────────────────────────────────
  it("V1: vault folders skipped by one app only", () => {
    expect({ vaultOnly: onlyIn(VAULT_EXCLUDE_DIRS, TOMES.vault.excludeDirs), tomesOnly: onlyIn(TOMES.vault.excludeDirs, VAULT_EXCLUDE_DIRS) })
      .toEqual({ vaultOnly: ["templates"], tomesOnly: ["13 - Planning", "14 - Ideas"] });
  });

  it("V2: Vault caps a vault walk at 5,000 notes and 12 folders; Tomes has no cap", () => {
    expect([MAX_VAULT_NOTES, MAX_VAULT_DEPTH, TOMES.vault.limits]).toEqual([5_000, 12, null]);
  });

  it("V3: Vault strips a fence whose closing --- has trailing blanks, runs on or ends the file; Tomes needs a line break", () => {
    expect(TOMES.fenceNeedsLineBreakAfterClose).toBe(true);
    for (const text of ["---\ntype: npc\n---  \nBody", "---\ntype: npc\n---x\n", "---\ntype: npc\n---"]) {
      expect(splitFrontmatter(text).frontmatter).toBe("type: npc");
      expect(parseNote(text, "A.md").type).toBe("npc");
    }
  });

  it("V4: Vault keeps an Obsidian type verbatim; Tomes maps it onto its own entity types", () => {
    expect(parseNote("---\ntype: plot-thread\n---\n", "A.md").type).toBe("plot-thread");
  });

  it("V5: Vault drops media embeds and points at note embeds; Tomes has no embed rule", () => {
    expect(resolveWikilinks("![[map.png]] ![[Place-Delta]]")).toBe(" (see: Place-Delta)");
  });

  it("V6: Vault reads `alias` as well as `aliases`", () => {
    expect(TOMES.vault.aliasKeys).toEqual(["aliases"]);
    expect(parseNote("---\nalias: Grey\n---\n", "A.md").aliases).toEqual(["Grey"]);
  });

  it("V7: Vault also relates by `location`, and takes a bare-text value as a target; Tomes takes wikilinks only", () => {
    expect(TOMES.vault.relationKeys).not.toContain("location");
    const { relations } = parseNote("---\nlocation: Place-Delta\nrelated: [\"[[Order-Kappa]]\", PC-Alpha]\n---\n", "A.md");
    expect(relations).toContainEqual({ key: "location", targets: ["Place-Delta"] });
    expect(relations).toContainEqual({ key: "related", targets: ["Order-Kappa", "PC-Alpha"] });
  });
});
