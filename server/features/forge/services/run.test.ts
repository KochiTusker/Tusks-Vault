// The forge reads a lore folder through the lore feature's own file reader,
// so a Word file or a PDF becomes the same text here as it does for the
// folder source. Pinned end to end: every readable file is read, and its
// text reaches a written note.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../platform/docx-text", () => ({
  extractDocxText: async () => "Place-Delta is the river port of the north.",
}));
vi.mock("../../../platform/pdf-text", async importOriginal => ({
  ...(await importOriginal<typeof import("../../../platform/pdf-text")>()),
  extractPdfText: async () => "Order-Kappa guards the old road.",
}));

const { runForge } = await import("./run");
const { FORGED_VAULT_MARKER } = await import("../../lore/index");

let dir: string;
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function written(outDir: string): string {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".md")) out.push(fs.readFileSync(p, "utf-8"));
    }
  };
  walk(outDir);
  return out.join("\n");
}

describe("runForge — reading the lore folder", () => {
  it("reads Markdown, Word and PDF files (any extension case) and writes their text into notes", async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "tusks-forge-"));
    const lore = path.join(dir, "lore");
    fs.mkdirSync(lore);
    fs.writeFileSync(path.join(lore, "PC-Alpha.md"), "# PC-Alpha\n\nPC-Alpha is a ranger from the hills.\n");
    fs.writeFileSync(path.join(lore, "Place-Delta.docx"), "PK");
    fs.writeFileSync(path.join(lore, "Order-Kappa.PDF"), "%PDF");
    fs.writeFileSync(path.join(lore, "portrait.png"), "not lore");

    const result = await runForge(lore, { outDir: path.join(dir, "Vault") });

    expect(result.documentsRead).toBe(3);
    const notes = written(path.join(dir, "Vault"));
    expect(notes).toContain("PC-Alpha is a ranger from the hills.");
    expect(notes).toContain("Place-Delta is the river port of the north.");
    expect(notes).toContain("Order-Kappa guards the old road.");
  });
});

describe("runForge — which files it reads", () => {
  it("skips hidden entries, logs folders at any depth and forged vaults, with no depth cap", async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "tusks-forge-"));
    const lore = path.join(dir, "lore");
    const at = (rel: string) => {
      fs.mkdirSync(path.dirname(path.join(lore, rel)), { recursive: true });
      fs.writeFileSync(path.join(lore, rel), `# ${path.basename(rel)}\n\nPC-Alpha was here.\n`);
    };
    for (const rel of [
      "Kept.md", ".hidden.md", "~$lock.md", ".dot/x.md", "~$dir/x.md", "logs/x.md", "Area/logs/x.md",
      "OldVault/x.md", `${"d/".repeat(30)}deep.md`,
    ]) at(rel);
    fs.writeFileSync(path.join(lore, "OldVault", FORGED_VAULT_MARKER), "");
    const seen: string[] = [];
    await runForge(lore, {
      outDir: path.join(dir, "Vault"),
      onProgress: p => { if (p.phase === "reading" && p.detail) seen.push(p.detail); },
    });
    expect(seen.sort()).toEqual(["Kept.md", `${"d/".repeat(30)}deep.md`]);
  });

  it("reads a lore path with `..` after a link as the folder it names", async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "tusks-forge-"));
    const lore = path.join(dir, "lore");
    fs.mkdirSync(path.join(dir, "elsewhere", "inner"), { recursive: true });
    fs.mkdirSync(lore);
    fs.writeFileSync(path.join(lore, "Kept.md"), "# Kept\n\nPC-Alpha was here.\n");
    fs.symlinkSync(path.join(dir, "elsewhere", "inner"), path.join(lore, "hop"), "junction");
    const result = await runForge(`${path.join(lore, "hop")}${path.sep}..`, { outDir: path.join(dir, "Vault") });
    expect(result.documentsRead).toBe(1);
  });
});
