// Walking an Obsidian vault — the read side, and nothing else.
//
// STRICTLY READ-ONLY. Vault points at a directory the user also edits by
// hand in Obsidian, so the contract is absolute: nothing in this folder
// (server/features/lore/services/obsidian/) ever writes, renames, or deletes inside
// the vault. Derived data — the AI map, the embeddings — is persisted to
// the app's own config dir instead. `readonly-guard.test.ts` asserts this
// mechanically, so a future edit that reaches for fs.writeFile in here
// fails the suite rather than quietly touching someone's notes.

import fs from "node:fs";
import path from "node:path";
import { walkTree } from "../walk-tree";
import { hasExcludeFolders, readVaultLayout, roleOf, type VaultLayout } from "../vault-layout";

/** Folders holding scaffolding rather than lore. Vault-relative POSIX
 *  prefixes. `_system` and `Templates` are Obsidian conventions; the
 *  graphify one is tooling output that would otherwise index itself.
 *  The fallback for a lore folder with no vault layout file: with one that
 *  names any `exclude` folder, those replace this list (ALWAYS_EXCLUDE_DIRS
 *  still apply). */
export const VAULT_EXCLUDE_DIRS = [
  "_system",
  "Templates",
  "templates",
  ".obsidian",
  ".trash",
  "_MOCs",
  "graphify-out",
];

/** Skipped whatever the vault layout says: Obsidian's own folders and
 *  tooling output are not part of how a user lays out their lore. The two
 *  dot folders are also caught by the dot-name rule; they are named here so
 *  this list reads as the whole set. */
const ALWAYS_EXCLUDE_DIRS = [".obsidian", ".trash", "graphify-out"];

/** Root-level scaffolding that must never ground as lore. Compared
 *  case-insensitively on the basename, so it holds at any depth. */
export const VAULT_EXCLUDE_FILES = new Set([
  "claude.md",
  "readme.md",
  "readme.txt",
  "license",
  "license.md",
  "contributing.md",
]);

// Hard ceilings, mirroring server/features/lore/services/loader.ts. A vault the user mis-points
// at their home directory must degrade rather than walk forever.
export const MAX_VAULT_NOTES = 5_000;
export const MAX_VAULT_DEPTH = 12;

export interface VaultNote {
  /** Vault-relative POSIX path, e.g. `NPCs/Ser Alric.md`. Stable across
   *  platforms, and used verbatim as the citation marker. */
  relPath: string;
  absPath: string;
  sizeBytes: number;
  modifiedMs: number;
}

function underAny(dirs: readonly string[], relChild: string): boolean {
  return dirs.some(d => relChild === d || relChild.startsWith(`${d}/`));
}

/** Does this layout decide the excluded folders? Only when it names at
 *  least one: a layout whose map marked nothing as scaffolding (or whose
 *  every exclude entry was dropped as malformed) keeps the fixed list, so
 *  template notes never start grounding as lore by accident. */
function layoutDecidesExcludes(layout: VaultLayout | null): layout is VaultLayout {
  return layout !== null && hasExcludeFolders(layout);
}

/** An excluded folder is never entered, whatever roles its sub-folders have. */
function isExcludedDir(relChild: string, layout: VaultLayout | null): boolean {
  if (!layoutDecidesExcludes(layout)) return underAny(VAULT_EXCLUDE_DIRS, relChild);
  return underAny(ALWAYS_EXCLUDE_DIRS, relChild) || roleOf(layout, relChild) === "exclude";
}

/** Would the walk, under this layout, skip the folder holding this note?
 *  Checks every ancestor, as the walk does by never entering an excluded
 *  folder. Used to keep a map built under an older layout from offering a
 *  note the current one excludes. */
export function isExcludedByLayout(relPath: string, layout: VaultLayout): boolean {
  if (!layoutDecidesExcludes(layout)) return false;
  const segments = relPath.split("/").slice(0, -1);
  return segments.some((_, i) => isExcludedDir(segments.slice(0, i + 1).join("/"), layout));
}

/**
 * Every indexable `.md` note in the vault, sorted by path.
 *
 * Sorted deliberately: the map's digest cache is keyed by path, but the
 * ORDER notes reach the summariser decides which ones share a batch, and a
 * stable order means a rebuild after an unrelated edit reuses the same
 * batches instead of re-summarising everything.
 *
 * `layout` defaults to the vault layout file in the lore folder; null means
 * none, and the hardcoded lists decide.
 */
export function walkVaultNotes(vaultPath: string, layout: VaultLayout | null = readVaultLayout()): VaultNote[] {
  if (!fs.existsSync(vaultPath)) return [];
  // Normalised, as this walk always read it: walkTree reads the root verbatim,
  // and a typed vault path may hold `..` after a link. No onUnreadable: an
  // unreadable subtree is skipped silently rather than failing the walk.
  const out = walkTree<VaultNote>(path.normalize(vaultPath), {
    maxDepth: MAX_VAULT_DEPTH,
    maxFiles: MAX_VAULT_NOTES,
    enterDir: ({ rel, name }) => !name.startsWith(".") && !isExcludedDir(rel, layout),
    visitFile: ({ rel, abs, name }) => {
      if (!name.toLowerCase().endsWith(".md")) return null;
      if (name.startsWith(".")) return null;
      if (VAULT_EXCLUDE_FILES.has(name.toLowerCase())) return null;
      let stat: fs.Stats;
      try {
        stat = fs.statSync(abs);
      } catch {
        return null;
      }
      return { relPath: rel, absPath: abs, sizeBytes: stat.size, modifiedMs: stat.mtimeMs };
    },
  });
  out.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return out;
}

/** The note title Obsidian would show: the filename stem. */
export function noteTitle(relPath: string): string {
  return path.basename(relPath, path.extname(relPath));
}

/**
 * Resolve a vault-relative path to an absolute one INSIDE the vault, or null.
 *
 * Same contract as server/features/lore/services/loader.ts safeKnowledgePath: the note path
 * arrives from a request (the model names a note it wants, or the dashboard
 * previews one), so traversal has to be refused rather than trusted.
 */
export function safeVaultPath(vaultPath: string, relPath: string): string | null {
  if (typeof relPath !== "string" || relPath.length === 0) return null;
  if (relPath.includes("\0")) return null;
  // A vault-relative path is POSIX by contract — walkVaultNotes always emits
  // `NPCs/Ser Alric.md`, never a backslash — so refusing backslashes rejects
  // nothing legitimate.
  //
  // It is here to make this function's answer independent of the OS. On
  // Windows `\` is a separator, so `..\..\keys.enc` escapes the vault and was
  // refused; on Linux it is an ordinary filename character, so the same string
  // resolved to a (harmless, non-existent) file INSIDE the vault and was
  // allowed. Neither behaviour was unsafe, but a guard whose answer depends on
  // the platform is one that has to be reasoned about twice, and its test can
  // only be right on one of them — which is exactly how this reached CI green
  // on Windows and red on Ubuntu.
  if (relPath.includes("\\")) return null;
  const root = path.resolve(vaultPath) + path.sep;
  const candidate = path.resolve(vaultPath, relPath);
  if (candidate + path.sep === root) return null; // the vault root itself is not a note
  if (!candidate.startsWith(root)) return null;
  return candidate;
}
