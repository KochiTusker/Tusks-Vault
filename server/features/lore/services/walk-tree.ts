// Walking a folder of lore: the one depth-first traversal the folder reader,
// the Obsidian reader and the forge share. Each caller keeps its own rules
// (which folders to enter, which files to keep, how deep, how many) and
// passes them in; this file only walks. It sits in lore rather than platform
// because only lore readers walk folders, and the Obsidian read-only guard has to
// cover it (see the next paragraph).
//
// READ-ONLY. The Obsidian reader walks a vault the user edits by hand through
// this, so it is held to the same guard as that reader
// (obsidian/readonly-guard.test.ts scans this file too).

import fs from "node:fs";
import path from "node:path";

/** One directory entry, as a rule sees it. */
export interface TreeEntry {
  /** Root-relative POSIX path, e.g. `Sessions/Session 1.md`. */
  rel: string;
  /** The root joined with `rel`: absolute only if the root is. */
  abs: string;
  name: string;
  /** Depth of the folder holding it: 0 for the root's own entries. */
  depth: number;
}

export interface WalkRules<T> {
  /** Deepest folder level entered; deeper folders are not read. */
  maxDepth?: number;
  /** Stop once this many results are kept; the walk stops mid-folder. */
  maxFiles?: number;
  /** Enter this folder? */
  enterDir(entry: TreeEntry): boolean;
  /** Keep this file, as what? null skips it. */
  visitFile(entry: TreeEntry): T | null;
  /** A folder that could not be read. Skipped either way. */
  onUnreadable?(absDir: string, err: unknown): void;
}

/**
 * Every file `visitFile` keeps, in depth-first readdir order. The root is read
 * exactly as given (not normalised); a caller that wants `a/link/..` resolved
 * lexically normalises it first. Only real folders and files are offered to
 * the rules: symlinks and other entries are skipped.
 */
export function walkTree<T>(root: string, rules: WalkRules<T>): T[] {
  const out: T[] = [];
  const maxDepth = rules.maxDepth ?? Infinity;
  const maxFiles = rules.maxFiles ?? Infinity;

  const visit = (rel: string, depth: number): void => {
    // The cap check here only matters for maxFiles 0; the loop below checks
    // before every entry.
    if (depth > maxDepth || out.length >= maxFiles) return;
    const absDir = rel ? path.join(root, rel) : root;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch (err) {
      rules.onUnreadable?.(absDir, err);
      return;
    }
    for (const dirent of entries) {
      if (out.length >= maxFiles) return;
      const childRel = rel ? `${rel}/${dirent.name}` : dirent.name;
      const entry: TreeEntry = { rel: childRel, abs: path.join(absDir, dirent.name), name: dirent.name, depth };
      if (dirent.isDirectory()) {
        if (rules.enterDir(entry)) visit(childRel, depth + 1);
        continue;
      }
      if (!dirent.isFile()) continue;
      const kept = rules.visitFile(entry);
      if (kept !== null) out.push(kept);
    }
  };

  visit("", 0);
  return out;
}
