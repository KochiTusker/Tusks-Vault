// The vault map is read from disk once per change, not once per question,
// and each note's vector is decoded once. Pinned so a cache cannot serve a
// map that has since been rebuilt or deleted.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const configDir = fs.mkdtempSync(path.join(os.tmpdir(), "tusks-mapcache-"));
const vault = fs.mkdtempSync(path.join(os.tmpdir(), "tusks-mapcache-vault-"));
let original: string | undefined;
beforeAll(() => {
  original = process.env.TUSKS_VAULT_CONFIG_DIR;
  process.env.TUSKS_VAULT_CONFIG_DIR = configDir;
});
afterAll(() => {
  if (original === undefined) delete process.env.TUSKS_VAULT_CONFIG_DIR;
  else process.env.TUSKS_VAULT_CONFIG_DIR = original;
  fs.rmSync(configDir, { recursive: true, force: true });
  fs.rmSync(vault, { recursive: true, force: true });
});

vi.mock("../../../../platform/embeddings", async importOriginal => ({
  ...(await importOriginal<typeof import("../../../../platform/embeddings")>()),
  embed: async () => new Float32Array([1, 0]),
}));

const { readVaultMap, writeVaultMap, deleteVaultMap, selectNotesForQuery } = await import("./map");
const vec = (x: number, y: number) => Buffer.from(new Float32Array([x, y]).buffer).toString("base64");
const mapFile = () => fs.readdirSync(configDir).filter(f => f.startsWith("vault-map.")).map(f => path.join(configDir, f))[0];

const mapWith = (summary: string) => ({
  version: 1,
  vaultPath: path.resolve(vault),
  builtAt: "2026-01-01T00:00:00.000Z",
  notes: [{ relPath: "A.md", title: "A", aliases: [], relations: "", summary, summarySource: "mechanical", sizeBytes: 1, hash: "h" }],
}) as unknown as Parameters<typeof writeVaultMap>[0];

describe("readVaultMap — cached until the file changes", () => {
  it("parses the file once while it is unchanged", () => {
    writeVaultMap(mapWith("first"));
    const parse = vi.spyOn(JSON, "parse");
    const a = readVaultMap(vault);
    const b = readVaultMap(vault);
    expect(a?.notes[0].summary).toBe("first");
    expect(b).toBe(a);
    expect(parse).toHaveBeenCalledTimes(1);
    parse.mockRestore();
  });

  it("reads a rebuilt map", () => {
    writeVaultMap(mapWith("first"));
    readVaultMap(vault);
    writeVaultMap(mapWith("second"));
    expect(readVaultMap(vault)?.notes[0].summary).toBe("second");
  });

  it("returns null once the map is deleted, and for an older map version", () => {
    writeVaultMap(mapWith("first"));
    readVaultMap(vault);
    deleteVaultMap(vault);
    expect(readVaultMap(vault)).toBeNull();
    writeVaultMap({ ...mapWith("old"), version: 0 });
    expect(readVaultMap(vault)).toBeNull();
  });

  it("reads a rebuilt map of the same length written by a rename", () => {
    writeVaultMap(mapWith("first"));
    expect(readVaultMap(vault)?.notes[0].summary).toBe("first");
    const file = mapFile();
    const next = JSON.stringify(mapWith("other"));
    expect(next.length).toBe(fs.readFileSync(file, "utf-8").length);
    fs.writeFileSync(`${file}.next`, next);
    fs.renameSync(`${file}.next`, file);
    expect(readVaultMap(vault)?.notes[0].summary).toBe("other");
  });

  it("keeps two vaults' maps apart", () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), "tusks-mapcache-other-"));
    try {
      writeVaultMap(mapWith("vault A"));
      writeVaultMap({ ...mapWith("vault B"), vaultPath: path.resolve(other) });
      expect(readVaultMap(vault)?.notes[0].summary).toBe("vault A");
      expect(readVaultMap(other)?.notes[0].summary).toBe("vault B");
      expect(readVaultMap(vault)?.notes[0].summary).toBe("vault A");
    } finally {
      deleteVaultMap(other);
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  it("reads again after a failed read instead of remembering it", () => {
    writeVaultMap(mapWith("first"));
    const read = vi.spyOn(fs, "readFileSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    });
    expect(readVaultMap(vault)).toBeNull();
    read.mockRestore();
    expect(readVaultMap(vault)?.notes[0].summary).toBe("first");
  });
});

describe("readVaultMap — this module's own writes drop the cache", () => {
  it("serves the new map even when the file's stat looks unchanged", () => {
    writeVaultMap(mapWith("first"));
    const st = fs.statSync(mapFile());
    const stat = vi.spyOn(fs, "statSync").mockReturnValue(st);
    try {
      expect(readVaultMap(vault)?.notes[0].summary).toBe("first");
      writeVaultMap(mapWith("second"));
      expect(readVaultMap(vault)?.notes[0].summary).toBe("second");
      const file = mapFile();
      deleteVaultMap(vault);
      fs.writeFileSync(file, JSON.stringify(mapWith("third"))); // not through writeVaultMap
      expect(readVaultMap(vault)?.notes[0].summary).toBe("third");
    } finally {
      stat.mockRestore();
    }
  });
});

describe("selectNotesForQuery — vectors decoded once per cached map", () => {
  it("ranks the same on a second question against the same cached map", async () => {
    const map = mapWith("x");
    map.notes = [
      { ...map.notes[0], relPath: "A.md", embedding: vec(1, 0) },
      { ...map.notes[0], relPath: "B.md", embedding: vec(0.9, 0.1) },
      { ...map.notes[0], relPath: "C.md" },
    ];
    writeVaultMap(map);
    const cached = readVaultMap(vault)!;
    const first = await selectNotesForQuery(cached, "q", 5);
    const from = vi.spyOn(Buffer, "from");
    const second = await selectNotesForQuery(readVaultMap(vault)!, "q", 5);
    expect(from.mock.calls.filter(c => (c as unknown[])[1] === "base64")).toHaveLength(0);
    from.mockRestore();
    expect(first.map(n => n.digest.relPath)).toEqual(["A.md", "B.md"]);
    expect(second).toEqual(first);
  });
});
