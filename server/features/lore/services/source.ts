// Which lore source answers: the one place that decides between the lore
// folder and an Obsidian vault.
//
// Every reader that behaves differently per source (the file list, the
// knowledge bundle for a question, the context estimate, the MCP source list)
// asks `activeLoreSource()` here rather than testing the settings itself:
// through `readActiveSource` when it has one reading per source, or by
// switching on `kind`. A third source is one more case here; each reader
// that has to learn it then reads it from one place.

import fs from "node:fs";
import { getSettings } from "../../settings/index";

/** The source lore is read from right now. */
export type ActiveSource = { kind: "folder" } | { kind: "obsidian"; vaultPath: string };

/**
 * The Obsidian vault when the user has chosen one AND it exists on disk; the
 * lore folder otherwise. A settings file naming a vault that has since been
 * moved or unmounted falls back to the folder source rather than reporting an
 * empty campaign.
 */
export function activeLoreSource(): ActiveSource {
  // An explicit TUSKS_VAULT_LORE_PATH outranks the stored source. Someone who
  // pins a lore path on the command line means THAT path: a grading harness
  // pointed at a fixture corpus must read the fixture, not a configured vault,
  // or its accuracy cases grade against the wrong documents.
  if ((process.env.TUSKS_VAULT_LORE_PATH ?? "").trim()) return { kind: "folder" };

  const settings = getSettings();
  if (settings.loreSource !== "obsidian") return { kind: "folder" };
  const p = (settings.obsidianVaultPath ?? "").trim();
  if (!p) return { kind: "folder" };
  try {
    if (!fs.statSync(p).isDirectory()) return { kind: "folder" };
  } catch {
    return { kind: "folder" };
  }
  return { kind: "obsidian", vaultPath: p };
}

/** One reading per source; the active one runs. */
export interface SourceReaders<T> {
  folder(): T;
  obsidian(vaultPath: string): T;
}

export function readActiveSource<T>(readers: SourceReaders<T>): T {
  const source = activeLoreSource();
  return source.kind === "obsidian" ? readers.obsidian(source.vaultPath) : readers.folder();
}
