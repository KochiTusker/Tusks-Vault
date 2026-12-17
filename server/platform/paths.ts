import fs from "fs";
import path from "path";
import envPaths from "env-paths";
import { writeJsonAtomic } from "./atomic-write";

const root = process.cwd();

// Most paths live at the repo root and never move.
//
// settingsPath() is a FUNCTION, not a constant, per the repo's lazy-path
// convention. A constant is computed once at import, so a test that changes
// cwd to a temp directory still resolves to the real settings.json and
// overwrites the developer's own configuration — which is exactly what
// happened. The rest of the app resolves paths lazily for this reason; this
// one had been missed.
export function settingsPath(): string {
  // TUSKS_VAULT_SETTINGS_PATH redirects the whole settings file, the way
  // TUSKS_VAULT_CONFIG_DIR redirects the key store and TUSKS_VAULT_LORE_PATH
  // redirects the corpus. It exists because the real settings.json can name an
  // Obsidian vault, and anything reading it inherits a path to the live
  // campaign — a test suite must never resolve, read or print a real lore path.
  const override = (process.env.TUSKS_VAULT_SETTINGS_PATH ?? "").trim();
  if (override) return path.resolve(override);
  return path.join(process.cwd(), "settings.json");
}
export const MODELS_CACHE_DIR = path.join(root, "models");

// Campaign-state files (clarifications, lore-gaps, embeddings) live inside
// the resolved Tusks-Lore folder so they survive clean reinstalls and follow
// the user's lore around. The actual values are computed below, after
// LORE_ROOT_DIR is resolved — declared `let` here and assigned at the bottom
// of the module.
export let CLARIFICATIONS_PATH: string;
export let LORE_GAPS_PATH: string;
export let EMBEDDINGS_PATH: string;
export let LOGS_DIR: string;
export let LOG_FILE_PATH: string;

// The repo-local lore directory. It is both the fallback location (used when
// no lore folder is chosen) and a migration source: when the user later
// chooses a lore folder, the loader moves their files across, so this stays a
// constant even when KNOWLEDGE_DIR points elsewhere.
export const REPO_LORE_DIR = path.join(root, "Lore");

// The repository working tree. Exported so the loader can refuse to migrate a
// user's lore INTO it: `isExternal` only means "not exactly REPO_LORE_DIR", so
// any other in-repo path — a test fixture directory, say — reads as external
// and would otherwise be treated as a valid migration destination.
export const REPO_ROOT_DIR = root;

// Conventional sub-directory inside an external Tusks-Lore root where Tomes
// writes its session-chronicle DOCX output, organised as
// `<root>/Sessions/<campaign>/Session-NN-DATE-{full,condensed}.docx`. Vault's
// loader walks the lore tree recursively so files here surface as regular
// lore documents. Kept as a constant so the literal lives in one place.
export const SESSIONS_SUBDIR = "Sessions";

// The lore folder is the one the user picks (in Tusk's Tomes, or here), with
// any name. Installs from before that found it by name beside the repository;
// while nothing else names a folder, such a folder is recorded once as
// Vault's own choice (settings.json loreFolderPath), so those installs keep
// it. Nothing is found by name after that.
const LEGACY_SIBLINGS = [
  path.resolve(root, "..", "Tusks-Lore"),
  path.resolve(root, "..", "tusks-lore"),
];

export type LoreResolutionReason =
  | "env" // TUSKS_VAULT_LORE_PATH was set
  | "settings" // settings.json loreFolderPath
  | "tomes" // the folder chosen in Tusk's Tomes (its lore-location.json)
  | "fallback"; // none of the above — repo-local Lore/

export interface ResolvedLore {
  /** The Tusks-Lore root — holds Tomes-managed metadata (tusks-lore.json)
   *  alongside the Sessions/ subdirectory and any user-uploaded lore docs.
   *  For the legacy fallback case this is the repo-local Lore/. */
  rootPath: string;
  /** Where the loader scans for lore documents. Always equals rootPath in
   *  the current design — kept as a separate field for forward-compat with
   *  any future "scan a sub-tree of the root" feature. */
  knowledgePath: string;
  reason: LoreResolutionReason;
  /** True iff the resolved root sits OUTSIDE the repo. The loader's
   *  migration logic only fires when this is true — we never want to move
   *  files INTO the repo-local Lore/. */
  isExternal: boolean;
  /** Set when an older install's ../Tusks-Lore was taken as the folder: the
   *  caller records it as the chosen folder so it is never looked up again. */
  adoptLegacy?: boolean;
}

/**
 * Pure resolution logic, separated for testability. Each input is read once
 * and decisions are deterministic in their order.
 *
 * Resolution priority:
 *   1. env override   → root = <env>
 *   2. settings       → root = <settings>
 *   3. Tomes' choice  → root = the lore folder chosen in Tusk's Tomes
 *   4. an older install's ../Tusks-Lore, adopted once as the settings choice
 *   5. fallback       → root = <repo>/Lore
 *
 * KNOWLEDGE_DIR equals rootPath in every case — the loader scans the entire
 * Tusks-Lore tree recursively (sessions live in Sessions/<campaign>/, user
 * docs at the root). The `knowledgePath` field on the result exists for
 * forward-compat in case a future feature wants a different sub-tree.
 */
export function resolveKnowledgeDir(opts: {
  envOverride?: string | null;
  settingsOverride?: string | null;
  /** The lore folder chosen in Tusk's Tomes, already checked to hold a
   *  tusks-lore.json marker. */
  tomesChoice?: string | null;
  isDir: (p: string) => boolean;
  legacySiblings?: string[];
  /** Tusk's Tomes has recorded a lore choice on this computer (its
   *  lore-location.json exists, even one it was told to forget). Tomes owns
   *  the shared choice then, so no older folder is adopted behind it. */
  tomesChoiceRecorded?: boolean;
  /** Tusk's Tomes is set up on this computer (its config dir exists). */
  tomesInstalled?: boolean;
  /** The folder holds Tomes' tusks-lore.json marker. */
  hasMarker?: (p: string) => boolean;
  repoLore: string;
}): ResolvedLore {
  const externalised = (raw: string, reason: "env" | "settings"): ResolvedLore => {
    const trimmed = raw.trim();
    const rootPath = path.isAbsolute(trimmed) ? trimmed : path.resolve(root, trimmed);
    return {
      rootPath,
      knowledgePath: rootPath,
      reason,
      // Repo-local Lore/ stays "internal" even when reached via settings —
      // the migration logic only fires when isExternal is true.
      isExternal: rootPath !== opts.repoLore,
    };
  };

  const env = opts.envOverride?.trim();
  if (env) return externalised(env, "env");

  const fromSettings = opts.settingsOverride?.trim();
  if (fromSettings) return externalised(fromSettings, "settings");

  const fromTomes = opts.tomesChoice?.trim();
  if (fromTomes && path.isAbsolute(fromTomes) && opts.isDir(fromTomes)) {
    return { rootPath: fromTomes, knowledgePath: fromTomes, reason: "tomes", isExternal: true };
  }

  // An older install's ../Tusks-Lore. Never behind a choice Tomes has
  // recorded (a Drive that is offline must not have the old folder adopted
  // in its place). A folder Tomes set up (it holds the marker), on a computer
  // where Tomes is installed, is Tomes' to adopt: Vault reads it this boot and
  // records nothing, so it follows whatever Tomes records next. Any other
  // (a Vault-only folder, or a container with no Tomes) is recorded once.
  if (!opts.tomesChoiceRecorded) {
    for (const candidate of opts.legacySiblings ?? LEGACY_SIBLINGS) {
      if (!opts.isDir(candidate)) continue;
      if (opts.tomesInstalled && opts.hasMarker?.(candidate)) {
        return { rootPath: candidate, knowledgePath: candidate, reason: "tomes", isExternal: true };
      }
      return {
        rootPath: candidate,
        knowledgePath: candidate,
        reason: "settings",
        isExternal: true,
        adoptLegacy: true,
      };
    }
  }

  // Fallback: repo-local Lore/, for an install with no lore folder chosen.
  return {
    rootPath: opts.repoLore,
    knowledgePath: opts.repoLore,
    reason: "fallback",
    isExternal: false,
  };
}

// Direct JSON read so paths.ts doesn't import settings.ts (which would
// cycle — settings.ts imports SETTINGS_PATH from here). Tolerates a
// missing/corrupt file: returns undefined and falls through to the next
// resolution step.
function readSettingsLoreFolderPath(): string | undefined {
  try {
    const p = settingsPath();
    if (!fs.existsSync(p)) return undefined;
    const raw = JSON.parse(fs.readFileSync(p, "utf-8")) as {
      loreFolderPath?: unknown;
    };
    if (typeof raw.loreFolderPath === "string" && raw.loreFolderPath.trim()) {
      return raw.loreFolderPath.trim();
    }
  } catch {
    /* ignore — fall through */
  }
  return undefined;
}

// The lore folder the user chose in Tusk's Tomes. Tomes lets the folder live
// anywhere (a synced drive, say), and records the choice in its own config
// dir; reading it here means moving the folder is one choice, made once, not
// one per app. Only a folder holding the shared tusks-lore.json marker counts,
// so a stale or hand-edited entry can never point the corpus at an arbitrary
// directory. The path matches Tomes' env-paths('tusks-tomes') config dir.
export function tomesLoreLocationFile(): string {
  return path.join(envPaths("tusks-tomes", { suffix: "" }).config, "lore-location.json");
}

function tomesConfigDir(): string {
  return envPaths("tusks-tomes", { suffix: "" }).config;
}

function readTomesChosenLorePath(): string | undefined {
  try {
    const p = tomesLoreLocationFile();
    if (!fs.existsSync(p)) return undefined;
    const raw = JSON.parse(fs.readFileSync(p, "utf-8")) as { path?: unknown };
    if (typeof raw.path !== "string") return undefined;
    const chosen = raw.path.trim();
    if (!chosen || !path.isAbsolute(chosen)) return undefined;
    if (!fs.existsSync(path.join(chosen, "tusks-lore.json"))) return undefined;
    return chosen;
  } catch {
    return undefined;
  }
}

function isExistingDir(p: string): boolean {
  try {
    return fs.existsSync(p) && fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

// Records an older install's ../Tusks-Lore as Vault's chosen folder, keeping
// every other field of settings.json. A settings file that cannot be read is
// left alone: the folder is still used this boot, and recording is tried again
// at the next.
function recordAdoptedLoreFolder(folder: string): void {
  try {
    const p = settingsPath();
    const raw = fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, "utf-8")) as unknown) : {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    writeJsonAtomic(p, { ...(raw as Record<string, unknown>), loreFolderPath: folder });
  } catch (err) {
    console.warn(`[paths] could not record ${folder} as the lore folder:`, err);
  }
}

// Resolution happens once at module load. A change in env / settings /
// filesystem layout requires a server restart to pick up — matches the
// existing Tusks-Tomes integration's restart-aware UX. The dashboard's
// /api/diagnostics surfaces the resolved path + reason so users can see
// which layer activated.
const RESOLVED = resolveKnowledgeDir({
  envOverride: process.env.TUSKS_VAULT_LORE_PATH,
  settingsOverride: readSettingsLoreFolderPath(),
  // Skipped when TUSKS_VAULT_LORE_PATH is set (it wins anyway), so the test
  // suite, which always sets it, never reads the developer's Tomes config.
  tomesChoice: process.env.TUSKS_VAULT_LORE_PATH?.trim() ? undefined : readTomesChosenLorePath(),
  tomesChoiceRecorded: !process.env.TUSKS_VAULT_LORE_PATH?.trim() && fs.existsSync(tomesLoreLocationFile()),
  tomesInstalled: !process.env.TUSKS_VAULT_LORE_PATH?.trim() && isExistingDir(tomesConfigDir()),
  hasMarker: (p) => fs.existsSync(path.join(p, "tusks-lore.json")),
  isDir: isExistingDir,
  repoLore: REPO_LORE_DIR,
});
if (RESOLVED.adoptLegacy) recordAdoptedLoreFolder(RESOLVED.rootPath);

/** Where lore documents live. Used by every loader/upload/attachment path. */
export const KNOWLEDGE_DIR = RESOLVED.knowledgePath;
/** The Tusks-Lore root (parent of KNOWLEDGE_DIR for external layouts,
 *  same as KNOWLEDGE_DIR for the legacy fallback). Where glossary.json /
 *  speakers.json / README.md live, and where Tomes writes its Sessions/
 *  subfolder. */
export const LORE_ROOT_DIR = RESOLVED.rootPath;
export const KNOWLEDGE_DIR_REASON: LoreResolutionReason = RESOLVED.reason;
export const KNOWLEDGE_DIR_IS_EXTERNAL = RESOLVED.isExternal;

// Resolve the campaign-state file paths inside LORE_ROOT_DIR now that we
// know where the lore folder lives. On the first boot after this change,
// any legacy files at the repo root are moved into LORE_ROOT_DIR — this is
// a one-time migration; thereafter all reads/writes target the new path.
CLARIFICATIONS_PATH = path.join(LORE_ROOT_DIR, "clarifications.json");
LORE_GAPS_PATH = path.join(LORE_ROOT_DIR, "lore_gaps.json");
EMBEDDINGS_PATH = path.join(LORE_ROOT_DIR, "clarifications.embeddings.json");
LOGS_DIR = path.join(LORE_ROOT_DIR, "logs");
LOG_FILE_PATH = path.join(LOGS_DIR, "tusks-vault.log");

// Ensure the lore root exists. If we're on the repo-local fallback the
// directory should already be a known location.
// A chosen folder that is missing (a synced drive not mounted, a renamed
// folder) is never created here: that would quietly answer from an empty
// local copy. Diagnostics report it (lore_root_missing) until it is back.
try {
  if (!RESOLVED.isExternal || isExistingDir(LORE_ROOT_DIR)) {
    fs.mkdirSync(LORE_ROOT_DIR, { recursive: true });
    fs.mkdirSync(LOGS_DIR, { recursive: true });
  } else {
    console.warn(`[paths] the lore folder ${LORE_ROOT_DIR} is missing; choose it again or reconnect its drive.`);
  }
} catch (err) {
  console.warn(`[paths] could not ensure lore root ${LORE_ROOT_DIR}:`, err);
}
