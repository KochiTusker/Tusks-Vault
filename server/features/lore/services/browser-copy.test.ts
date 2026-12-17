import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  addBrowserCopyFiles,
  beginBrowserCopy,
  browserCopyMapFile,
  browserCopyName,
  clearBrowserCopies,
  finishBrowserCopy,
  forgetBrowserCopy,
} from "./browser-copy";
import { walkVaultNotes } from "./obsidian/walk";
import { activeLoreSource } from "./source";
import { getSettings, saveSettings } from "../../settings/index";

afterEach(() => clearBrowserCopies());

function send(
  name: string,
  files: Array<{ path: string; text: string; modifiedMs?: number }>,
  obsidian = true,
  inUse = "",
) {
  const begun = beginBrowserCopy(name);
  if (!begun.ok) throw new Error(JSON.stringify(begun));
  const added = addBrowserCopyFiles(begun.uploadId, files.map(f => ({ modifiedMs: 0, ...f })));
  const done = finishBrowserCopy(begun.uploadId, obsidian, inUse);
  return { begun, added, done };
}

describe("browser copy", () => {
  it("writes the notes sent, keeps their dates, and reads back through the one vault walk", () => {
    const when = Date.UTC(2026, 0, 2);
    const { added, done } = send("Vault-Alpha", [
      { path: "NPCs/PC-Alpha.md", text: "# PC-Alpha", modifiedMs: when },
      { path: "Places/Place-Delta.md", text: "# Place-Delta" },
    ]);
    expect(added).toEqual({ ok: true, received: 2, skipped: 0 });
    if (!done.ok) throw new Error(JSON.stringify(done));
    expect(done.name).toBe("Vault-Alpha");
    expect(browserCopyName(done.path)).toBe("Vault-Alpha");
    expect(fs.existsSync(path.join(done.path, ".obsidian"))).toBe(true);
    const notes = walkVaultNotes(done.path, null);
    expect(notes.map(n => n.relPath)).toEqual(["NPCs/PC-Alpha.md", "Places/Place-Delta.md"]);
    expect(Math.round(notes[0].modifiedMs)).toBe(when);
  });

  it("skips what the rules refuse, and never writes outside the copy", () => {
    const { added, done } = send("Vault-Beta", [
      { path: "../escape.md", text: "x" },
      { path: ".obsidian/app.md", text: "x" },
      { path: "image.png", text: "x" },
      { path: "Kept.md", text: "x" },
    ]);
    expect(added).toEqual({ ok: true, received: 1, skipped: 3 });
    if (!done.ok) throw new Error(JSON.stringify(done));
    expect(fs.existsSync(path.join(path.dirname(done.path), "escape.md"))).toBe(false);
    expect(walkVaultNotes(done.path, null).map(n => n.relPath)).toEqual(["Kept.md"]);
  });

  it("refuses an upload it did not start, and one a newer upload replaced", () => {
    expect(addBrowserCopyFiles("nope", [])).toMatchObject({ ok: false });
    const first = beginBrowserCopy("Vault-Gamma");
    const second = beginBrowserCopy("Vault-Gamma");
    if (!first.ok || !second.ok) throw new Error("begin failed");
    expect(addBrowserCopyFiles(first.uploadId, [])).toMatchObject({ ok: false });
    expect(finishBrowserCopy(second.uploadId, false)).toMatchObject({ ok: true });
  });

  it("a second copy of the same folder replaces the first", () => {
    send("Vault-Delta", [{ path: "Old.md", text: "x" }]);
    const { done } = send("Vault-Delta", [{ path: "New.md", text: "y" }]);
    if (!done.ok) throw new Error(JSON.stringify(done));
    expect(walkVaultNotes(done.path, null).map(n => n.relPath)).toEqual(["New.md"]);
  });

  it("answers as the vault while it exists, and the lore folder once the run ends", () => {
    const { done } = send("Vault-Epsilon", [{ path: "Note.md", text: "x" }]);
    if (!done.ok) throw new Error(JSON.stringify(done));
    const saved = getSettings();
    const before = { loreSource: saved.loreSource, obsidianVaultPath: saved.obsidianVaultPath };
    const lorePath = process.env.TUSKS_VAULT_LORE_PATH;
    delete process.env.TUSKS_VAULT_LORE_PATH;
    try {
      saveSettings({ ...saved, loreSource: "obsidian", obsidianVaultPath: done.path });
      expect(activeLoreSource()).toEqual({ kind: "obsidian", vaultPath: done.path });
      clearBrowserCopies(); // what a restart does
      expect(activeLoreSource()).toEqual({ kind: "folder" });
    } finally {
      process.env.TUSKS_VAULT_LORE_PATH = lorePath;
      saveSettings({ ...getSettings(), ...before });
    }
  });

  it("keeps a copy's map beside the copy, and forgets both on request", () => {
    const { done } = send("Vault-Zeta", [{ path: "Note.md", text: "x" }]);
    if (!done.ok) throw new Error(JSON.stringify(done));
    const mapFile = browserCopyMapFile(done.path)!;
    expect(mapFile).toContain("vault-map.Vault-Zeta.json");
    fs.writeFileSync(mapFile, "{}");
    expect(forgetBrowserCopy(done.path)).toBe(true);
    expect(fs.existsSync(done.path)).toBe(false);
    expect(fs.existsSync(mapFile)).toBe(false);
  });

  it("is not a browser copy: a vault read from disk", () => {
    expect(browserCopyName("/home/user/Vault")).toBeNull();
    expect(browserCopyMapFile("/home/user/Vault")).toBeNull();
    expect(forgetBrowserCopy("/home/user/Vault")).toBe(false);
  });

  it("keeps only the copy just read and the one the vault setting names", () => {
    const a = send("Vault-Alpha", [{ path: "a.md", text: "a" }]).done;
    if (!a.ok) throw new Error("a");
    const b = send("Vault-Beta", [{ path: "b.md", text: "b" }], true, a.path).done;
    if (!b.ok) throw new Error("b");
    fs.writeFileSync(browserCopyMapFile(a.path)!, "{}");
    fs.writeFileSync(browserCopyMapFile(b.path)!, "{}");
    const c = send("Vault-Gamma", [{ path: "c.md", text: "c" }], true, a.path).done;
    if (!c.ok) throw new Error("c");
    expect(fs.existsSync(a.path)).toBe(true);
    expect(fs.existsSync(browserCopyMapFile(a.path)!)).toBe(true);
    expect(fs.existsSync(b.path)).toBe(false);
    expect(fs.existsSync(browserCopyMapFile(b.path)!)).toBe(false);
    expect(fs.existsSync(c.path)).toBe(true);
  });

  it("reading the same folder again drops the map of the old copy", () => {
    const first = send("Vault-Alpha", [{ path: "a.md", text: "a" }]).done;
    if (!first.ok) throw new Error("first");
    fs.writeFileSync(browserCopyMapFile(first.path)!, "{}");
    const again = send("Vault-Alpha", [{ path: "b.md", text: "b" }]).done;
    if (!again.ok) throw new Error("again");
    expect(again.path).toBe(first.path);
    expect(fs.readdirSync(again.path).filter(f => f.endsWith(".md"))).toEqual(["b.md"]);
    expect(fs.existsSync(browserCopyMapFile(again.path)!)).toBe(false);
  });

  it("skips a note whose name the copy cannot hold, and keeps the rest", () => {
    const { added } = send("Vault-Alpha", [
      { path: "a.md", text: "a" },
      { path: "a.md/b.md", text: "b" },
      { path: "c.md", text: "c", modifiedMs: 1e300 },
    ]);
    expect(added).toEqual({ ok: true, received: 2, skipped: 1 });
  });

  it.skipIf(typeof process.getuid !== "function")("keeps the area private, and refuses one it does not own", () => {
    const { done } = send("Vault-Alpha", [{ path: "a.md", text: "a" }]);
    if (!done.ok) throw new Error("done");
    const area = path.dirname(path.dirname(done.path));
    expect(fs.statSync(area).mode & 0o777).toBe(0o700);
    clearBrowserCopies();
    const elsewhere = fs.mkdtempSync(path.join(path.dirname(area), "tusks-vault-elsewhere-"));
    fs.symlinkSync(elsewhere, area);
    try {
      expect(beginBrowserCopy("Vault-Alpha").ok).toBe(false);
      expect(fs.readdirSync(elsewhere)).toEqual([]);
    } finally {
      fs.unlinkSync(area);
      fs.rmSync(elsewhere, { recursive: true, force: true });
    }
  });
});
