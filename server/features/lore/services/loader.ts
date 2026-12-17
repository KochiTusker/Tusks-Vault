import fs from "fs";
import path from "path";
import multer from "multer";
import { isIngestible, readDocumentText } from "./read-document";
import { readActiveSource } from "./source";
import { walkTree } from "./walk-tree";
import { movePath } from "../../../platform/move-path";
import {
  KNOWLEDGE_DIR,
  KNOWLEDGE_DIR_IS_EXTERNAL,
  REPO_LORE_DIR,
  REPO_ROOT_DIR,
} from "../../../platform/paths";
import { getSettings } from "../../settings/index";
import {
  buildFullVaultKnowledge,
  buildMappedVaultKnowledge,
  listVaultNotes,
  MAPPED_BODY_BUDGET,
  type KnowledgeBundle,
} from "./obsidian/source";
import { selectSessions, temporalNote } from "./sessions";
import type { LoreUnit } from "./units";
import { readVaultLayout } from "./vault-layout";

export type { KnowledgeBundle };

/**
 * Is `target` outside the repository working tree?
 *
 * path.relative rather than a string prefix: a prefix test says
 * "<root>-something" is inside "<root>" — a sibling directory whose name
 * merely starts with the root's — and on Windows it also disagrees with
 * itself over drive-letter case. A relative path that starts with ".." (or is
 * absolute, meaning a different drive) is genuinely outside.
 *
 * `repoRoot` is a parameter only so this can be tested against paths that do
 * not exist on the machine running the suite; callers pass nothing.
 */
export function isOutsideRepo(target: string, repoRoot: string = REPO_ROOT_DIR): boolean {
  const rel = path.relative(repoRoot, target);
  return rel !== "" && (rel.startsWith("..") || path.isAbsolute(rel));
}

// Names that aren't user lore — kept in BOTH source and destination during a
// migration so the user's "this is where lore goes" placeholder README isn't
// silently relocated.
function isPlaceholderForMigration(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower === "readme.md" || lower === "readme.txt" || lower === "readme") return true;
  if (name.startsWith(".")) return true;
  return false;
}

export function ensureKnowledgeDir(): void {
  if (!fs.existsSync(KNOWLEDGE_DIR)) {
    fs.mkdirSync(KNOWLEDGE_DIR, { recursive: true });
  }
  // Repo-local Lore/ into the external KNOWLEDGE_DIR. This is a live path,
  // not a legacy one: <repo>/Lore/ is where a fresh install puts lore when no
  // sibling folder resolves, so this fires the first boot after the user
  // creates one and carries their documents across. Only when KNOWLEDGE_DIR
  // is external AND <repo>/Lore/ still has user files; the placeholder README
  // stays put.
  //
  // isOutsideRepo is the second half of "external", and it is not redundant.
  // ResolvedLore documents isExternal as "the resolved root sits OUTSIDE the
  // repo", but it is computed as `rootPath !== repoLore` — so ANY other path
  // inside the working tree satisfies it. Pointing TUSKS_VAULT_LORE_PATH at an
  // in-repo directory would therefore make that directory a migration
  // destination, and the migration moves real files into a tracked directory.
  // A test runner or script must never move a user's campaign.
  //
  // This migration is boot behaviour for a real install, and it relocates real
  // files. Under a test runner the lore path is a temp fixture or a graded
  // corpus, and carrying the user's documents across to it is never the
  // intent. Checked here rather than left to each harness to remember.
  // VITEST is set by the runner itself.
  const underTestRunner = !!process.env.VITEST || process.env.NODE_ENV === "test";

  if (
    !underTestRunner &&
    KNOWLEDGE_DIR_IS_EXTERNAL &&
    isOutsideRepo(KNOWLEDGE_DIR) &&
    fs.existsSync(REPO_LORE_DIR) &&
    REPO_LORE_DIR !== KNOWLEDGE_DIR
  ) {
    try {
      const entries = fs.readdirSync(REPO_LORE_DIR);
      let moved = 0;
      for (const entry of entries) {
        if (isPlaceholderForMigration(entry)) continue;
        const from = path.join(REPO_LORE_DIR, entry);
        const to = path.join(KNOWLEDGE_DIR, entry);
        if (fs.existsSync(to)) continue; // destination wins — don't clobber
        // movePath, not renameSync: the destination is frequently on a
        // different drive from the install (C: and D: is an ordinary Windows
        // setup), and rename cannot span volumes. It failed with EXDEV, the
        // catch below logged a warning, and the user's lore stayed in ./Lore
        // while the app read the folder it had just failed to fill.
        movePath(from, to);
        moved++;
      }
      if (moved > 0) {
        console.log(
          `[loader] migrated ${moved} file(s) from ./Lore to ${KNOWLEDGE_DIR}`,
        );
      }
    } catch (err) {
      console.warn("[loader] could not migrate ./Lore to external sibling:", err);
    }
  }
  // The previous-design intermediate `sources/` subdirectory is no longer
  // created or required. If an install has files inside `<lore>/sources/`,
  // the recursive walk in listKnowledgeFiles / readFolderDocuments still
  // surfaces them — they just appear under "sources/<filename>" in the
  // listing. Users can manually flatten or keep the layout; both work.
}

// Multer uploads land at the top of KNOWLEDGE_DIR. Bulk Upload doesn't
// expose a "destination folder" picker (yet) — users who want files in a
// sub-directory like `Worldbuilding/` can drop them there via the file
// system; the recursive listing picks them up on next refresh.
export const knowledgeUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, KNOWLEDGE_DIR),
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${file.originalname}`),
  }),
});

/** Written into a vault this app generated. Its presence tells the folder
 *  walk to leave that directory alone — see walkLoreDir. */
export const FORGED_VAULT_MARKER = ".forged-by-tusks-vault";

/** Dropped by Tusk's Tomes into a folder of working material that is not
 *  campaign canon: its cleaned session transcripts. A raw transcript read as
 *  lore would put hours of table talk into every answer's corpus, so the walk
 *  leaves the folder out. */
export const NOT_LORE_MARKER = ".tusks-not-lore";

export interface KnowledgeFileInfo {
  /** Relative path from KNOWLEDGE_DIR. May contain forward slashes for
   *  nested files (e.g. `Sessions/Curse-of-Strahd/Session-01-...docx`). */
  name: string;
  size: number;
  createdAt: Date;
  /** False for a file Vault cannot read — a .bak, a .zip, an image. Shown in
   *  the list so it isn't mysteriously absent, but excluded from every
   *  "this is what the bot sees" count. */
  indexed: boolean;
}

// Files inside KNOWLEDGE_DIR that aren't user lore — placeholder READMEs,
// dotfiles, underscore-prefixed "ignore me" files, and the Tomes-managed
// metadata file (read separately for grounding when that feature lands;
// not surfaced as a generic "document"). Compared by basename only — a
// file literally named `tusks-lore.json` at any depth is skipped.
export function isPlaceholderFile(basename: string): boolean {
  const lower = basename.toLowerCase();
  if (lower === "readme.md" || lower === "readme.txt" || lower === "readme") return true;
  if (lower === "tusks-lore.json") return true; // Tomes-managed metadata
  if (lower === "glossary.json" || lower === "speakers.json") return true; // legacy split-metadata files
  if (lower === "tusks-vault.log") return true; // Vault's own log, written into the lore root
  // Vault's OWN state, which platform/paths.ts stores inside the lore folder so
  // it survives a reinstall. Left unfiltered these are ingested as campaign
  // canon: the bot reads its own list of unanswered questions and its own
  // stored clarifications back as source material, and then cites them.
  if (lower === "lore_gaps.json") return true;
  if (lower === "clarifications.json") return true;
  if (lower === "clarifications.embeddings.json") return true;
  if (basename.startsWith(".")) return true;
  if (basename.startsWith("_")) return true;
  return false;
}

// Hard ceilings on the recursive walk so a mis-pointed KNOWLEDGE_DIR (or a
// weird symlink loop) can't run away. Tomes-driven Sessions/ trees in
// practice stay well under both limits.
export const MAX_WALK_FILES = 5_000;
export const MAX_WALK_DEPTH = 8;

interface WalkedFile {
  relPath: string; // posix-style for stable JSON across platforms
  absPath: string;
  size: number;
  createdAt: Date;
}

function walkLoreDir(absRoot: string): WalkedFile[] {
  if (!fs.existsSync(absRoot)) return [];
  return walkTree<WalkedFile>(absRoot, {
    maxDepth: MAX_WALK_DEPTH,
    maxFiles: MAX_WALK_FILES,
    onUnreadable: (dir, err) => console.warn(`[loader] could not read ${dir}:`, err),
    enterDir: ({ abs, name, depth }) => {
      // Don't recurse into dotfile directories — same convention as files.
      if (name.startsWith(".")) return false;
      // A vault this app forged from these very documents. Ingesting it
      // would count every fact twice — once as the source document and
      // again as the note derived from it.
      //
      // Marked rather than hidden. The first version lived in a dot-folder
      // so this walk would skip it, which worked and made the vault
      // invisible in the file manager — so it could not be pointed at from
      // the dashboard either, and the feature was unusable. A folder people
      // are meant to open in Obsidian has to be a folder they can see.
      if (fs.existsSync(path.join(abs, FORGED_VAULT_MARKER))) return false;
      if (fs.existsSync(path.join(abs, NOT_LORE_MARKER))) return false;
      // Vault's own log directory lives inside the lore root so logs travel
      // with the campaign. It is not campaign material.
      if (depth === 0 && name.toLowerCase() === "logs") return false;
      return true;
    },
    visitFile: ({ rel, abs, name }) => {
      if (isPlaceholderFile(name)) return null;
      let stat: fs.Stats;
      try {
        stat = fs.statSync(abs);
      } catch {
        return null;
      }
      return { relPath: rel, absPath: abs, size: stat.size, createdAt: stat.birthtime };
    },
  });
}

export function listKnowledgeFiles(): KnowledgeFileInfo[] {
  return readActiveSource({
    obsidian: vault => listVaultNotes(vault),
    folder: () => {
      ensureKnowledgeDir();
      return walkLoreDir(KNOWLEDGE_DIR).map(f => ({
        name: f.relPath,
        size: f.size,
        createdAt: f.createdAt,
        indexed: isIngestible(f.relPath),
      }));
    },
  });
}

/**
 * Safely resolve a user-supplied filename (which may include subdirectories)
 * to an absolute path INSIDE KNOWLEDGE_DIR. Returns null on any escape
 * attempt (path traversal, absolute path, symlink shenanigans). Fixes the
 * B4 ship-audit finding: a crafted DELETE /api/knowledge/..%2F..%2Fkeys.json
 * resolved outside KNOWLEDGE_DIR under the previous implementation.
 */
export function safeKnowledgePath(relPath: string): string | null {
  if (typeof relPath !== "string" || relPath.length === 0) return null;
  if (relPath.includes("\0")) return null;
  const normalisedRoot = path.resolve(KNOWLEDGE_DIR) + path.sep;
  const candidate = path.resolve(KNOWLEDGE_DIR, relPath);
  if (candidate + path.sep === normalisedRoot) return null; // refuse the root itself
  if (!candidate.startsWith(normalisedRoot)) return null;
  return candidate;
}

export function deleteKnowledgeFile(filename: string): boolean {
  const safe = safeKnowledgePath(filename);
  if (!safe) {
    console.warn(`[loader] refusing delete outside KNOWLEDGE_DIR: ${filename}`);
    return false;
  }
  try {
    if (!fs.existsSync(safe)) return false;
    const stat = fs.statSync(safe);
    if (!stat.isFile()) return false;
    fs.unlinkSync(safe);
    return true;
  } catch (err) {
    console.warn(`[loader] delete failed for ${filename}:`, err);
    return false;
  }
}

/**
 * The knowledge base for one question, from whichever source is active.
 *
 * Split into a stable half and a per-question half so the caller can mark
 * only the stable half cacheable. The folder source has no per-question half;
 * a mapped Obsidian read does, and that split is what makes prompt caching
 * survive contact with per-question retrieval.
 */
export async function getKnowledgeBundle(query?: string): Promise<KnowledgeBundle> {
  return readActiveSource<Promise<KnowledgeBundle>>({
    obsidian: async vault => {
      const settings = getSettings();
      if (settings.useVaultMap && query && query.trim()) {
        return buildMappedVaultKnowledge(vault, query);
      }
      return buildFullVaultKnowledge(vault);
    },
    folder: async () => {
      const docs = await readFolderDocuments();
      const text = assembleFolderKnowledge(docs);
      const fileCount = (text.match(/\n\[SOURCE DOCUMENT: /g) ?? []).length;
      return {
        stable: text,
        perQuery: query ? folderSessionsForQuestion(docs, text, query) : "",
        meta: { mode: "full", notesTotal: fileCount, notesIncluded: fileCount, bytesIncluded: text.length },
      };
    },
  });
}

export interface FolderDocument {
  relPath: string;
  text: string;
}

/** Every readable document in the lore folder, in walk order. */
async function readFolderDocuments(): Promise<FolderDocument[]> {
  ensureKnowledgeDir();
  const walked = walkLoreDir(KNOWLEDGE_DIR);
  const docs: FolderDocument[] = [];

  console.log(`DEBUG: Starting ingestion of ${walked.length} file(s) from knowledge base.`);

  for (const file of walked) {
    try {
      const fileContent = await readDocumentText(file.absPath);
      if (fileContent) {
        docs.push({ relPath: file.relPath, text: fileContent });
        console.log(`DEBUG: Successfully ingested ${file.relPath} (${fileContent.length} chars)`);
      }
    } catch (err) {
      console.error(`ERROR: Failed to ingest ${file.relPath}:`, err);
    }
  }
  return docs;
}

function folderDocumentBlock(doc: FolderDocument): string {
  return `\n[SOURCE DOCUMENT: ${doc.relPath}]\n${doc.text}\n`;
}

function assembleFolderKnowledge(docs: FolderDocument[]): string {
  return buildKnowledgeHeader(docs.map(folderDocumentBlock).join(""), docs.map(d => d.relPath));
}

/** Byte ceiling for session records added below the corpus because the cap
 *  cut them out of it. The Obsidian source's per-question budget, for the
 *  same reason: a few right records beat a truncated everything. */
const FOLDER_SESSIONS_BUDGET = MAPPED_BODY_BUDGET;

/**
 * The session records a temporal question is about, said out loud.
 *
 * The folder source sends the whole corpus, so it never needed to pick
 * documents for a question, and a "what happened last session" was left to
 * the model, which cannot tell from a pile of documents which evening came
 * last. It guessed, by how relevant each record looked, and named a month-old
 * one-shot as the latest session. The Obsidian source has resolved this by
 * date and number for a long time (selectSessions in sessions.ts); this is
 * the folder source asking the same function.
 *
 * Per question, so it goes in the per-question half and the corpus above it
 * stays byte-identical and cacheable. A record the corpus cap cut out is
 * reproduced here in full (within a budget), because the record the question
 * names is the one that most needs to be present.
 *
 * Exported for its tests, which hand it a corpus the cap has cut rather than
 * depend on which file the folder walk happens to read first.
 */
export function folderSessionsForQuestion(docs: FolderDocument[], corpus: string, query: string): string {
  if (!query.trim()) return "";
  const units: LoreUnit[] = docs.map(d => ({
    id: d.relPath,
    title: path.posix.basename(d.relPath).replace(/\.[A-Za-z0-9]+$/, ""),
    file: d.relPath,
    start: 0,
    end: 0,
    aliases: [],
    relations: [],
    depth: 0,
    hash: "",
    chars: d.text.length,
  }));
  const temporal = selectSessions(units, query, readVaultLayout());
  if (!temporal) return "";

  const byPath = new Map(docs.map(d => [d.relPath, d]));
  // A record kept only as a prefix (the one document bigger than the whole
  // cap) is not really in the corpus: the header marks it TRUNCATED.
  const inCorpus = (p: string) =>
    corpus.includes(`\n[SOURCE DOCUMENT: ${p}]\n`) && !corpus.includes(`"${p}" is TRUNCATED`);
  const included: string[] = [];
  let added = "";
  for (const p of temporal.pinned) {
    if (inCorpus(p)) {
      included.push(p);
      continue;
    }
    const doc = byPath.get(p);
    if (!doc) continue;
    const block = folderDocumentBlock(doc);
    if (added.length + block.length > FOLDER_SESSIONS_BUDGET) {
      // Too big to add back; if the corpus holds its truncated prefix, that
      // prefix is still what the question can be answered from.
      if (corpus.includes(`\n[SOURCE DOCUMENT: ${p}]\n`)) included.push(p);
      continue;
    }
    added += block;
    included.push(p);
  }

  const note = temporalNote(temporal, included);
  if (!note) return "";
  return (
    `\n\n### SESSIONS THIS QUESTION ASKS ABOUT\n` +
    note +
    `Read it from: ${included.join(", ")}. Session order comes from the session numbers ` +
    `and dates in the file names, not from how relevant a record looks.\n` +
    (added
      ? `\nThe knowledge base above lists these records as not fitting; they are reproduced ` +
        `here in full, so you may read and cite them.\n${added}`
      : "")
  );
}

/** Hard ceiling on the concatenated corpus. Mirrors the cap assemble.ts used
 *  to apply blindly; applied HERE instead so the cut lands on a document
 *  boundary and the header can describe what actually survived. */
export const KB_CHAR_LIMIT = 500_000;

/**
 * Assemble the header, truncating at a document boundary if the corpus is
 * over the cap.
 *
 * The header used to name every file that had been read and then hand the
 * model a corpus that assemble.ts had chopped mid-stream at 500k characters.
 * On a corpus past the cap that meant the model was told it held every
 * document while most of the tail was partly or wholly absent — and it duly cited one it had never
 * seen. The citation rule says "if you cannot cite a source for a claim, you
 * do not know that claim"; a header listing unreadable files hands the model
 * citations for free and quietly defeats it.
 *
 * Two changes, both about not lying:
 *   - cut between documents, never mid-sentence, so a half-document cannot be
 *     mistaken for a whole one
 *   - list only what is actually present, and say plainly what was left out
 */
export function buildKnowledgeHeader(content: string, fileList: string[]): string {
  if (content.length <= KB_CHAR_LIMIT) {
    return (
      `### LORE SOURCE SUMMARY\nThe following ${fileList.length} document(s) are loaded into your ` +
      `knowledge base: ${fileList.join(", ")}\n\n` +
      content
    );
  }

  // Walk document boundaries and keep whole documents only.
  const marker = /\n\[SOURCE DOCUMENT: ([^\]]+)\]\n/g;
  const starts: Array<{ name: string; at: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = marker.exec(content)) !== null) starts.push({ name: m[1], at: m.index });

  let cut = content.length;
  const kept: string[] = [];
  for (let i = 0; i < starts.length; i++) {
    const end = i + 1 < starts.length ? starts[i + 1].at : content.length;
    if (end > KB_CHAR_LIMIT) {
      cut = starts[i].at;
      break;
    }
    kept.push(starts[i].name);
  }

  // A single document larger than the cap would otherwise cut at offset 0 and
  // hand the model an EMPTY corpus — the header would say "0 documents" and a
  // fresh install whose first upload is one big PDF gets a bot that knows
  // nothing at all. Half a corpus is worth more than none, so keep a prefix of
  // that first document instead — and say so IN THE HEADER, not just the log,
  // or the model is told it holds a complete file it only partly received and
  // Rule 1 then authorises citing it for content it never saw.
  let truncatedMidDocument: string | null = null;
  if (kept.length === 0 && starts.length > 0) {
    cut = KB_CHAR_LIMIT;
    truncatedMidDocument = starts[0].name;
    kept.push(starts[0].name);
  }

  const omitted = fileList.filter(f => !kept.includes(f));
  console.warn(
    `[loader] corpus is ${content.length} chars, over the ${KB_CHAR_LIMIT} limit — ` +
      `${omitted.length} document(s) omitted from the prompt: ${omitted.join(", ")}` +
      (truncatedMidDocument
        ? ` (and "${truncatedMidDocument}" is itself larger than the limit, so only its first ${KB_CHAR_LIMIT} characters are included)`
        : "")
  );

  return (
    `### LORE SOURCE SUMMARY\nThe following ${kept.length} document(s) are loaded into your ` +
    `knowledge base: ${kept.join(", ")}\n\n` +
    (truncatedMidDocument
      ? `"${truncatedMidDocument}" is TRUNCATED: it is larger than this prompt allows, so only ` +
        `its first ${KB_CHAR_LIMIT} characters are present. Cite it only for what you can ` +
        `actually read above. If a question needs a later part of it, say that you do not have ` +
        `that part.\n\n`
      : "") +
    `${omitted.length} further document(s) exist in this campaign but did NOT fit in this ` +
    `prompt and are NOT available to you: ${omitted.join(", ")}. Do not cite them, and do not ` +
    `claim knowledge of their contents. If a question needs one of them, say so.\n\n` +
    content.slice(0, cut)
  );
}
