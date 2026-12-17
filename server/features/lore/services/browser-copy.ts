// A vault chosen in the browser, kept for as long as this server runs.
//
// Where Tusk's Vault cannot see the user's disk (a container),
// the dashboard opens the browser's own folder window, reads the notes of the
// folder picked and sends them here. They are written to a folder in the
// system's temporary directory, and that folder then stands in for the vault
// path: every reader (the walk, the notes, the map, the MCP and Discord
// answers) reads it exactly as it reads a vault on disk, so there is no
// second way of reading lore.
//
// It lasts one run. The temporary folder is emptied when the server starts,
// so after a restart the saved vault path names nothing, the active source
// falls back to the lore folder (source.ts), and the dashboard offers to read
// the folder again. In a container the temporary directory can be memory.
//
// Nothing here touches the user's own folder: the browser only ever reads it.
// The derived vault map for a copy is kept beside the copy, not in the config
// directory, so it goes when the copy goes.

import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configDir } from "../../../platform/app-data";
import {
  BROWSER_COPY_MAX_FILE_BYTES,
  BROWSER_COPY_MAX_FILES,
  BROWSER_COPY_MAX_TOTAL_BYTES,
  copyFolderName,
  isCopyablePath,
  type BrowserCopyFile,
} from "../../../../shared/browser-folder";

/** This install's temporary area. Keyed by the config dir so two installs
 *  (or two test sandboxes) on one machine never share one. */
function root(): string {
  const key = createHash("sha256").update(path.resolve(configDir())).digest("hex").slice(0, 12);
  return path.join(os.tmpdir(), `tusks-vault-browser-copy-${key}`);
}
const vaultsDir = () => path.join(root(), "vaults");
const stagingDir = () => path.join(root(), "staging");
const mapsDir = () => path.join(root(), "maps");

interface Upload {
  id: string;
  name: string;
  dir: string;
  files: number;
  bytes: number;
}

/** One upload at a time: a new one abandons any other. */
let current: Upload | null = null;

export type CopyResult<T> = ({ ok: true } & T) | { ok: false; error: string };

/** Empty the temporary area. Run once at boot, so a copy never outlives the
 *  run it was made in. */
export function clearBrowserCopies(): void {
  current = null;
  try {
    fs.rmSync(root(), { recursive: true, force: true });
  } catch (err) {
    // Never a reason not to start: an area that could not be cleared is
    // refused by ownRoot() before anything reads or writes it.
    console.warn(`[obsidian] could not clear old browser copies: ${(err as Error).message}`);
  }
}

/** The temporary area, made private to this user. The system's temporary
 *  directory is shared with every account on the machine and this name can
 *  be worked out, so another account could make it first: as a link
 *  elsewhere, or a folder of its own notes that a saved vault path would then
 *  read. Vault uses the area only when it is a real directory it owns,
 *  readable by it alone. */
function ownRoot(): void {
  const dir = root();
  try {
    fs.mkdirSync(dir, { mode: 0o700 });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
  }
  const st = fs.lstatSync(dir);
  const posix = typeof process.getuid === "function";
  if (!st.isDirectory() || st.isSymbolicLink() || (posix && st.uid !== process.getuid!())) {
    throw new Error(`${dir} belongs to someone else. Restart Tusk's Vault, or remove that folder.`);
  }
  if (posix && (st.mode & 0o077) !== 0) fs.chmodSync(dir, 0o700);
}

/** Start receiving a folder. */
export function beginBrowserCopy(name: unknown): CopyResult<{ uploadId: string }> {
  if (typeof name !== "string" || !name.trim()) return { ok: false, error: "Give the folder's name." };
  try {
    ownRoot();
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  fs.rmSync(stagingDir(), { recursive: true, force: true });
  const id = randomBytes(12).toString("hex");
  const dir = path.join(stagingDir(), id);
  fs.mkdirSync(dir, { recursive: true });
  current = { id, name: copyFolderName(name), dir, files: 0, bytes: 0 };
  return { ok: true, uploadId: id };
}

function upload(id: unknown): Upload | null {
  return current && typeof id === "string" && id === current.id ? current : null;
}

/** Add a batch of notes. A note the rules refuse is skipped and counted, not
 *  fatal: one odd file name should not cost the user the whole vault. */
export function addBrowserCopyFiles(id: unknown, files: unknown): CopyResult<{ received: number; skipped: number }> {
  const up = upload(id);
  if (!up) return { ok: false, error: "That upload has ended. Choose the folder again." };
  if (!Array.isArray(files)) return { ok: false, error: "files must be a list." };
  let received = 0;
  let skipped = 0;
  for (const raw of files as Partial<BrowserCopyFile>[]) {
    const rel = raw?.path;
    const text = raw?.text;
    if (typeof rel !== "string" || typeof text !== "string" || !isCopyablePath(rel)) {
      skipped++;
      continue;
    }
    const bytes = Buffer.byteLength(text, "utf8");
    if (bytes > BROWSER_COPY_MAX_FILE_BYTES) {
      skipped++;
      continue;
    }
    if (up.files >= BROWSER_COPY_MAX_FILES || up.bytes + bytes > BROWSER_COPY_MAX_TOTAL_BYTES) {
      return { ok: false, error: "That folder is bigger than Tusk's Vault reads as a vault." };
    }
    const abs = path.join(up.dir, ...rel.split("/"));
    // isCopyablePath already refuses every way out; this is the second lock.
    if (!abs.startsWith(up.dir + path.sep)) {
      skipped++;
      continue;
    }
    try {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, text, "utf8");
    } catch {
      // A name the copy can't hold (a note and a folder both called a.md).
      skipped++;
      continue;
    }
    const when = Number(raw.modifiedMs);
    if (Number.isFinite(when) && when > 0 && when < 8.64e15) fs.utimesSync(abs, new Date(when), new Date(when));
    up.files++;
    up.bytes += bytes;
    received++;
  }
  return { ok: true, received, skipped };
}

/** Finish: the copy replaces any earlier copy of a folder with the same name,
 *  and its path is handed back for the caller to inspect and use. Every other
 *  copy goes too, bar the one the vault setting names (`inUse`): a copy
 *  nobody reads is only memory in a container. The map of an earlier copy
 *  of this folder goes with it, so the map is made again from the notes just
 *  read. */
export function finishBrowserCopy(
  id: unknown,
  isObsidianVault: unknown,
  inUse = "",
): CopyResult<{ path: string; name: string }> {
  const up = upload(id);
  if (!up) return { ok: false, error: "That upload has ended. Choose the folder again." };
  current = null;
  // The one thing the copy keeps of the folder's own settings: that it has
  // them, so the dashboard still says "Obsidian vault".
  if (isObsidianVault === true) fs.mkdirSync(path.join(up.dir, ".obsidian"), { recursive: true });
  const dest = path.join(vaultsDir(), up.name);
  fs.mkdirSync(vaultsDir(), { recursive: true });
  fs.mkdirSync(mapsDir(), { recursive: true });
  const keep = browserCopyName(inUse);
  for (const other of fs.readdirSync(vaultsDir())) {
    if (other === keep && other !== up.name) continue;
    fs.rmSync(path.join(vaultsDir(), other), { recursive: true, force: true });
    fs.rmSync(mapFileFor(other), { force: true });
  }
  fs.renameSync(up.dir, dest);
  return { ok: true, path: dest, name: up.name };
}

/** The folder name, when this vault path is a browser copy (whether or not it
 *  still exists); null for a vault read from disk. */
export function browserCopyName(vaultPath: string): string | null {
  if (!vaultPath) return null;
  const parent = path.dirname(path.resolve(vaultPath));
  return parent === path.resolve(vaultsDir()) ? path.basename(vaultPath) : null;
}

/** Forget a copy now, rather than at the next restart. */
export function forgetBrowserCopy(vaultPath: string): boolean {
  const name = browserCopyName(vaultPath);
  if (!name) return false;
  fs.rmSync(path.join(vaultsDir(), name), { recursive: true, force: true });
  fs.rmSync(mapFileFor(name), { force: true });
  return true;
}

const mapFileFor = (name: string) => path.join(mapsDir(), `vault-map.${name}.json`);

/** Where a copy's vault map is kept: beside the copy, so it goes with it.
 *  Null for a vault read from disk, whose map lives in the config dir. */
export function browserCopyMapFile(vaultPath: string): string | null {
  const name = browserCopyName(vaultPath);
  return name ? mapFileFor(name) : null;
}
