// "Obsidian vault: <where> [Choose vault… / Change vault…]" — the one control
// for picking the vault, drawn in the Lore tab's source card and in Settings.
// Both run the same flow (src/lib/vault-picker.ts), so the computer's folder
// window and the browser's behave the same wherever the button is pressed.

import { useState } from "react";
import { BookMarked, FolderOpen } from "lucide-react";
import { FlameLoader } from "../FlameLoader";
import { pickVault, useVault } from "../../lib/vault-picker";
import type { VaultStatus } from "./ObsidianVaultPanel";
import type { CopyProgress } from "../../lib/browser-folder";

/** Where the vault is, in words: the folder's name for a copy read in the
 *  browser (its path is a temporary folder on the server), else its path. */
export function describeVault(status: VaultStatus | null): string {
  if (!status?.vaultPath) return "none chosen";
  return status.browserCopy ? `${status.browserCopy} (read in your browser)` : status.vaultPath;
}

interface RowProps {
  status: VaultStatus | null;
  choosing: boolean;
  onChoose: () => void;
}

export function VaultChooserRow({ status, choosing, onChoose }: RowProps) {
  const chosen = !!status?.vaultPath;
  return (
    <div
      data-slot="vault-chooser"
      className="flex flex-col gap-3 rounded-xl border border-gold-400/20 bg-black/20 p-3 sm:flex-row sm:items-center"
    >
      <BookMarked size={16} className="hidden flex-shrink-0 text-verdigris-400 sm:block" />
      <div className="min-w-0 flex-1 text-xs">
        <span className="font-bold uppercase tracking-widest text-white/60">Obsidian vault</span>
        <span className="mx-1.5 text-white/30">·</span>
        <code className={`break-all font-mono ${chosen ? "text-gold-200/90" : "text-white/40"}`}>
          {describeVault(status)}
        </code>
      </div>
      <button
        onClick={onChoose}
        disabled={choosing || !status}
        className="flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-gold-400/40 bg-gold-400/15 px-4 py-2 text-xs font-bold text-gold-300 transition-all hover:bg-gold-400/25 disabled:opacity-50"
      >
        {choosing ? <FlameLoader size={12} /> : <FolderOpen size={13} />}
        {chosen ? "Change vault…" : "Choose vault…"}
      </button>
    </div>
  );
}

interface Props {
  status: VaultStatus | null;
  refreshStatus: () => Promise<void> | void;
  /** Refetch the Lore tab's document list: the source switch changes it. */
  onSourceChanged: () => void;
}

/** The self-contained chooser: pick a folder, then use it as the lore source. */
export function VaultChooser({ status, refreshStatus, onSourceChanged }: Props) {
  const [choosing, setChoosing] = useState(false);
  const [progress, setProgress] = useState<CopyProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const choose = async () => {
    setError(null);
    setNote(null);
    setChoosing(true);
    try {
      const picked = await pickVault(status?.folderWindow, setProgress);
      if (!picked) return;
      const path = picked.kind === "path" ? picked.path : picked.inspection.ok ? picked.inspection.path : undefined;
      if (!path) {
        setError(picked.kind === "copy" ? (picked.inspection.error ?? "That folder could not be read.") : "No folder was chosen.");
        return;
      }
      const refusal = await useVault(path);
      if (refusal) {
        setError(refusal);
        return;
      }
      if (picked.kind === "copy" && picked.skipped) {
        setNote(`${picked.skipped} note${picked.skipped === 1 ? " was" : "s were"} left out: too big, past the limit for one vault, or a name that can't be kept.`);
      }
      await refreshStatus();
      onSourceChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setChoosing(false);
      setProgress(null);
    }
  };

  return (
    <div>
      <VaultChooserRow status={status} choosing={choosing} onChoose={() => void choose()} />
      {progress && (
        <p className="mt-2 text-[11px] text-white/60">
          {progress.phase === "reading" ? "Reading notes" : "Sending notes"} — {progress.done} of {progress.total}
        </p>
      )}
      <p className="mt-1.5 text-[10px] leading-relaxed text-white/30">
        Choosing a vault makes it the lore source; it is only ever read. Build its map and switch back to
        the lore folder on the Lore tab.
      </p>
      {note && <p className="mt-2 text-[11px] text-yellow-200/80">{note}</p>}
      {error && (
        <div className="mt-2 rounded-md border border-red-400/30 bg-red-500/[0.06] px-3 py-2 text-xs text-red-200/85">
          {error}
        </div>
      )}
    </div>
  );
}
