import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { walkTree, type TreeEntry } from "./walk-tree";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "tusks-walk-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
for (const f of ["a.md", "b/c.md", "b/d/e.md", "b/d/f/g.md", "z.md", "y/h.md"]) {
  fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
  fs.writeFileSync(path.join(root, f), "x");
}
fs.symlinkSync(path.join(root, "b"), path.join(root, "link-dir"), "junction");
// A file link needs admin rights on Windows.
if (process.platform !== "win32") fs.symlinkSync(path.join(root, "a.md"), path.join(root, "link-file.md"));

const realReaddir = fs.readdirSync;
/** Readdir in name order, so the walk's own order can be asserted exactly. */
function sortedReaddir(failOn?: string) {
  return vi.spyOn(fs, "readdirSync").mockImplementation(((dir: string, opts: object) => {
    if (failOn && dir === failOn) throw new Error("EACCES");
    const entries = realReaddir(dir, opts as { withFileTypes: true }) as fs.Dirent[];
    return entries.sort((x, y) => (x.name < y.name ? -1 : 1));
  }) as typeof fs.readdirSync);
}
afterEach(() => vi.restoreAllMocks());

const all = { enterDir: () => true, visitFile: (e: TreeEntry) => e.rel };

describe("walkTree", () => {
  it("walks depth-first in readdir order, with root-relative POSIX paths and their depth", () => {
    sortedReaddir();
    expect(walkTree(root, { enterDir: () => true, visitFile: e => `${e.rel}@${e.depth}` }))
      .toEqual(["a.md@0", "b/c.md@1", "b/d/e.md@2", "b/d/f/g.md@3", "y/h.md@1", "z.md@0"]);
    expect(walkTree(root, { enterDir: () => true, visitFile: e => e.abs })).toContain(path.join(root, "b", "d", "e.md"));
  });

  it("enters only the folders the rules allow, and keeps only what visitFile returns", () => {
    sortedReaddir();
    expect(walkTree(root, { enterDir: e => e.name !== "d", visitFile: e => (e.name === "z.md" ? null : e.rel) }))
      .toEqual(["a.md", "b/c.md", "y/h.md"]);
  });

  it("offers no symlink or other non-file entry to the rules", () => {
    const offered: string[] = [];
    walkTree(root, { enterDir: e => (offered.push(e.name), true), visitFile: e => (offered.push(e.name), e.rel) });
    expect(offered).not.toContain("link-dir");
    expect(offered).not.toContain("link-file.md");
  });

  it("reads no folder deeper than maxDepth", () => {
    sortedReaddir();
    expect(walkTree(root, { ...all, maxDepth: 1 })).toEqual(["a.md", "b/c.md", "y/h.md", "z.md"]);
  });

  it("stops mid-folder once maxFiles results are kept, and enters no later folder", () => {
    sortedReaddir();
    const entered: string[] = [];
    expect(walkTree(root, { ...all, maxFiles: 2, enterDir: e => (entered.push(e.rel), true) })).toEqual(["a.md", "b/c.md"]);
    expect(entered).toEqual(["b"]);
    expect(walkTree(root, { ...all, maxFiles: 0 })).toEqual([]);
  });

  it("reports a folder it cannot read and keeps walking its siblings", () => {
    sortedReaddir(path.join(root, "b", "d"));
    const unreadable: string[] = [];
    expect(walkTree(root, { ...all, onUnreadable: d => unreadable.push(d) })).toEqual(["a.md", "b/c.md", "y/h.md", "z.md"]);
    expect(unreadable).toEqual([path.join(root, "b", "d")]);
  });

  it("reads the root exactly as given", () => {
    const spy = sortedReaddir();
    const spelled = `${root}${path.sep}.${path.sep}`;
    walkTree(spelled, all);
    expect(spy.mock.calls[0][0]).toBe(spelled);
    const missing: string[] = [];
    expect(walkTree(path.join(root, "nope"), { ...all, onUnreadable: d => missing.push(d) })).toEqual([]);
    expect(missing).toEqual([path.join(root, "nope")]);
  });
});
