// Choosing the Obsidian vault folder: the one flow every "Choose vault…"
// button runs, whether it sits in the Lore tab's source card or in Settings.
//
// Where the server shares a desktop with the user ("computer"), it opens the
// computer's own folder window and answers a path. Anywhere else (a
// container) the browser opens its own folder window and the notes are sent
// to the server as a copy (src/lib/browser-folder.ts). The server's status
// says which applies (`folderWindow`); this module only follows it.

import { chooseFolderInBrowser, sendFolderToVault, type ChosenFolder, type CopyProgress } from "./browser-folder";
import { sendJson } from "./api";

export interface VaultInspection {
  ok: boolean;
  error?: string;
  path?: string;
  isObsidianVault?: boolean;
  noteCount?: number;
  folders?: Array<{ name: string; count: number }>;
  frontmatterKeys?: string[];
  notesWithAliases?: number;
}

/** What the person chose. `null` (from pickVault) means they closed the
 *  window without choosing. */
export type PickedVault =
  | { kind: "path"; path: string }
  | { kind: "copy"; folder: ChosenFolder; inspection: VaultInspection; skipped: number };

/** Open the folder window the status names and, for the browser's, send the
 *  notes over. Must run inside the click that asked for it. Throws with a
 *  sentence the dashboard can show. */
export async function pickVault(
  folderWindow: "computer" | "browser" | undefined,
  onProgress: (p: CopyProgress) => void,
): Promise<PickedVault | null> {
  if (folderWindow === "computer") {
    const res = await sendJson("/api/obsidian/pick-folder", "POST", {});
    const data = (await res.json()) as { ok: boolean; path?: string; reason?: string; detail?: string };
    if (data.ok && data.path) return { kind: "path", path: data.path };
    if (data.reason === "cancelled") return null;
    throw new Error(data.detail ?? "The folder window could not open. Paste the folder's path instead.");
  }
  const folder = await chooseFolderInBrowser();
  if (!folder) return null;
  const { inspection, skipped } = await sendFolderToVault<VaultInspection>(folder, onProgress);
  return { kind: "copy", folder, inspection, skipped };
}

/** Make a chosen vault the lore source. `path` is a typed or picked path, or
 *  the path of a copy the server already holds. Answers the server's error
 *  text, or null on success. */
export async function useVault(path: string): Promise<string | null> {
  const res = await sendJson("/api/obsidian/source", "POST", { source: "obsidian", path, useVaultMap: true });
  if (res.ok) return null;
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  return data.error ?? "Could not switch source.";
}
