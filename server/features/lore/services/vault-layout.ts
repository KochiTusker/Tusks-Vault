// The vault layout: which folders of an Obsidian vault hold what.
//
// Tusk's Tomes' map pass gives each folder of the vault a role and writes
// them to `.tusks-vault-layout.json` at the root of the lore folder. Vault
// only reads that file. The format is a contract between two repositories
// that share no code, written down in docs/dev/decisions/0009-vault-layout-file.md;
// Tomes keeps its own reader of the same shape.
//
// No file, or a file this reader does not understand, means "no layout", and
// every caller then behaves exactly as it did before the file existed. That
// is why every failure below returns null instead of throwing: a half-written
// or hand-edited file must never stop a question being answered.

import fs from "node:fs";
import path from "node:path";
import { LORE_ROOT_DIR } from "../../../platform/paths";

export const VAULT_LAYOUT_FILENAME = ".tusks-vault-layout.json";
export const VAULT_LAYOUT_VERSION = 1;

export type FolderRole = "canon" | "session-log" | "reference" | "exclude";
const ROLES: ReadonlySet<string> = new Set<FolderRole>(["canon", "session-log", "reference", "exclude"]);

/** Bounds from the contract. The file comes from an AI-written map, so its
 *  size is not something to trust. */
const MAX_ROLES = 200;
const MAX_CORE_NOTES = 50;
const MAX_PATH = 160;
/** Far above any real layout (200 short keys is a few KB); a larger file is
 *  not read at all. */
const MAX_FILE_BYTES = 256 * 1024;

export interface VaultLayout {
  /** Vault-relative POSIX folder → role. Covers everything under the folder. */
  roles: Record<string, FolderRole>;
  /** Vault-relative note paths. Read for completeness; Vault does not act on
   *  them yet (they are Tomes' retrieval hints). */
  coreNotes: string[];
}

/** A vault-relative POSIX path the contract allows: no leading or trailing
 *  slash, no backslash, no empty, `.` or `..` segment. */
function isRelativeVaultPath(p: unknown): p is string {
  if (typeof p !== "string" || p.length === 0 || p.length > MAX_PATH) return false;
  if (p.includes("\\") || p.includes("\0")) return false;
  return p.split("/").every(seg => seg.length > 0 && seg !== "." && seg !== "..");
}

/** Parse a layout document. Null when the whole file is unusable; a single
 *  bad entry is dropped and the rest stand. */
export function parseVaultLayout(raw: unknown): VaultLayout | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const doc = raw as Record<string, unknown>;
  if (doc.version !== VAULT_LAYOUT_VERSION) return null;
  if (!doc.roles || typeof doc.roles !== "object" || Array.isArray(doc.roles)) return null;

  // No prototype: a folder key such as "__proto__" is then an ordinary key.
  const roles: Record<string, FolderRole> = Object.create(null);
  let kept = 0;
  for (const [folder, role] of Object.entries(doc.roles as Record<string, unknown>)) {
    if (kept >= MAX_ROLES) break;
    if (!isRelativeVaultPath(folder) || typeof role !== "string" || !ROLES.has(role)) continue;
    roles[folder] = role as FolderRole;
    kept++;
  }

  const coreNotes = Array.isArray(doc.coreNotes)
    ? doc.coreNotes.filter(isRelativeVaultPath).slice(0, MAX_CORE_NOTES)
    : [];

  return { roles, coreNotes };
}

/** The layout in the current lore folder, or null. Read on each call: the
 *  file is small, every caller already walks the whole vault from disk, and
 *  a map rebuilt in Tomes then takes effect on the next question without a
 *  restart. */
export function readVaultLayout(loreRoot: string = LORE_ROOT_DIR): VaultLayout | null {
  const file = path.join(loreRoot, VAULT_LAYOUT_FILENAME);
  let text: string;
  try {
    if (fs.statSync(file).size > MAX_FILE_BYTES) return null;
    text = fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
  try {
    return parseVaultLayout(JSON.parse(text));
  } catch {
    return null;
  }
}

/** The role of a vault-relative path: the longest folder key that equals it
 *  or contains it. Undefined when no key matches. */
export function roleOf(layout: VaultLayout, relPath: string): FolderRole | undefined {
  let best: string | undefined;
  for (const folder of Object.keys(layout.roles)) {
    if (relPath !== folder && !relPath.startsWith(`${folder}/`)) continue;
    if (best === undefined || folder.length > best.length) best = folder;
  }
  return best === undefined ? undefined : layout.roles[best];
}

/** True when the layout names at least one exclude folder, which is when
 *  its excludes replace the fixed list. */
export function hasExcludeFolders(layout: VaultLayout): boolean {
  return Object.values(layout.roles).includes("exclude");
}

/** True when the layout names at least one session-log folder, which is when
 *  it replaces the word-"session" guess. */
export function hasSessionLogFolders(layout: VaultLayout): boolean {
  return Object.values(layout.roles).includes("session-log");
}
