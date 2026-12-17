import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  isPlaceholderFile,
  folderSessionsForQuestion,
  getKnowledgeBundle,
  listKnowledgeFiles,
  FORGED_VAULT_MARKER,
  NOT_LORE_MARKER,
} from "./loader";
import { isIngestible } from "./read-document";
import { KNOWLEDGE_DIR } from "../../../platform/paths";

describe("isPlaceholderFile — what is NOT campaign material", () => {
  it("skips scaffolding a user did not write", () => {
    expect(isPlaceholderFile("README.md")).toBe(true);
    expect(isPlaceholderFile("readme.txt")).toBe(true);
  });

  it("skips Vault's own state stored inside the lore folder", () => {
    // platform/paths.ts keeps these beside the campaign so they survive a
    // reinstall. Unfiltered, the bot ingests its own list of unanswered
    // questions and its own stored clarifications as canon, and then cites
    // them back — a closed loop where its bookkeeping becomes lore.
    expect(isPlaceholderFile("lore_gaps.json")).toBe(true);
    expect(isPlaceholderFile("clarifications.json")).toBe(true);
    expect(isPlaceholderFile("clarifications.embeddings.json")).toBe(true);
    expect(isPlaceholderFile("tusks-vault.log")).toBe(true);
  });

  it("skips companion-tool metadata", () => {
    expect(isPlaceholderFile("tusks-lore.json")).toBe(true);
    expect(isPlaceholderFile("glossary.json")).toBe(true);
  });

  it("is case-insensitive, because filenames on disk are not consistent", () => {
    expect(isPlaceholderFile("Lore_Gaps.JSON")).toBe(true);
  });

  it("skips dot- and underscore-prefixed files by convention", () => {
    expect(isPlaceholderFile(".hidden.md")).toBe(true);
    expect(isPlaceholderFile("_draft.md")).toBe(true);
  });

  it("keeps real campaign documents", () => {
    // The filter must not creep: a campaign legitimately has a file with
    // "lore" or "notes" in its name.
    for (const name of ["Characters.md", "World Overview.md", "lore-primer.md", "Session Notes.docx"]) {
      expect(isPlaceholderFile(name)).toBe(false);
    }
  });
});

describe("isIngestible", () => {
  it("accepts the document formats a campaign actually uses", () => {
    for (const f of ["a.md", "a.docx", "a.pdf", "a.txt"]) expect(isIngestible(f)).toBe(true);
  });

  it("rejects a backup or an archive", () => {
    for (const f of ["a.md.bak", "a.zip", "a.png"]) expect(isIngestible(f)).toBe(false);
  });
});

describe("FORGED_VAULT_MARKER", () => {
  it("is a dotfile, so it never shows up as a note in Obsidian", () => {
    expect(FORGED_VAULT_MARKER.startsWith(".")).toBe(true);
  });
});

describe("NOT_LORE_MARKER", () => {
  // Tusk's Tomes writes each session's cleaned transcript into
  // <lore>/Transcripts/ and marks the folder. Read as lore, hours of table
  // talk would enter every answer's corpus.
  it("leaves a marked folder out of the corpus and keeps its neighbours", () => {
    // KNOWLEDGE_DIR is the test sandbox (vitest.setup.ts), never a campaign.
    const marked = path.join(KNOWLEDGE_DIR, "Transcripts-test");
    const kept = path.join(KNOWLEDGE_DIR, "Sessions-test");
    try {
      fs.mkdirSync(path.join(marked, "PC-Alpha Saga"), { recursive: true });
      fs.writeFileSync(path.join(marked, NOT_LORE_MARKER), "");
      fs.writeFileSync(path.join(marked, "PC-Alpha Saga", "Session-01-transcript.md"), "(Zuri) Hello.");
      fs.mkdirSync(kept, { recursive: true });
      fs.writeFileSync(path.join(kept, "Session-01-full.md"), "# Chronicle");

      const names = listKnowledgeFiles().map((f) => f.name);
      expect(names).toContain("Sessions-test/Session-01-full.md");
      expect(names.some((n) => n.startsWith("Transcripts-test/"))).toBe(false);
    } finally {
      fs.rmSync(marked, { recursive: true, force: true });
      fs.rmSync(kept, { recursive: true, force: true });
    }
  });

  it("is a dotfile, so it never shows up as a note", () => {
    expect(NOT_LORE_MARKER.startsWith(".")).toBe(true);
  });
});

describe("listKnowledgeFiles — the folder walk's limits", () => {
  // KNOWLEDGE_DIR is the test sandbox (vitest.setup.ts), never a campaign.
  const dir = path.join(KNOWLEDGE_DIR, "Walk-limits-test");
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("lists at most 5,000 files, so a mis-pointed folder degrades rather than walks forever", () => {
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 0; i <= 5_000; i++) fs.writeFileSync(path.join(dir, `n${i}.md`), "x");
    expect(listKnowledgeFiles()).toHaveLength(5_000);
  });

  it("warns about a folder it cannot read and lists the rest", () => {
    const blocked = path.join(dir, "Blocked");
    fs.mkdirSync(blocked, { recursive: true });
    fs.writeFileSync(path.join(dir, "Kept.md"), "x");
    const real = fs.readdirSync;
    const err = new Error("EACCES");
    vi.spyOn(fs, "readdirSync").mockImplementation(((d: string, o: object) => {
      if (d === blocked) throw err;
      return real(d, o as { withFileTypes: true });
    }) as typeof fs.readdirSync);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(listKnowledgeFiles().map((f) => f.name)).toContain("Walk-limits-test/Kept.md");
    expect(warn).toHaveBeenCalledWith(`[loader] could not read ${blocked}:`, err);
  });
});

describe("getKnowledgeBundle — 'last session' from a lore folder", () => {
  // KNOWLEDGE_DIR is the test sandbox (vitest.setup.ts), never a campaign.
  // The shape that went wrong: a one-shot filed beside a long campaign, both
  // numbering from session 1. Asked "what happened in the last session", the
  // folder source sent the whole corpus and left the model to work out which
  // evening came last; it named the one-shot from a month earlier.
  const dir = path.join(KNOWLEDGE_DIR, "Sessions");
  const write = (rel: string, body: string) => {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, body);
  };
  const LATEST = "Sessions/Run-Beta/Session-42-2026-12-10-full.md";
  const ONE_SHOT = "Sessions/Run-Alpha/Session-01-2026-11-12-full.md";
  const seed = () => {
    write("Run-Alpha/Session-01-2026-11-12-full.md", "# One-shot\nThe party met PC-Alpha at the docks.\n");
    write("Run-Beta/Session-01-2026-01-05-full.md", "# Session 1\nThe campaign began.\n");
    write("Run-Beta/Session-41-2026-12-03-full.md", "# Session 41\nPC-Beta lost the map.\n");
    write("Run-Beta/Session-42-2026-12-10-full.md", "# Session 42\nPC-Beta found the map again.\n");
  };
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(path.join(KNOWLEDGE_DIR, "Filler"), { recursive: true, force: true });
  });

  it("names the newest session by date and number, not the one-shot", async () => {
    seed();
    const { stable, perQuery } = await getKnowledgeBundle("what happened in the last session");
    expect(perQuery).toContain("### SESSIONS THIS QUESTION ASKS ABOUT");
    expect(perQuery).toMatch(/most recent session on record is session 42 from "Run-Beta"/);
    expect(perQuery).toContain(`Read it from: ${LATEST}.`);
    expect(perQuery).not.toContain(ONE_SHOT);
    // The record was already in the corpus, so it is named, not repeated.
    expect(stable).toContain(`[SOURCE DOCUMENT: ${LATEST}]`);
    expect(perQuery).not.toContain("[SOURCE DOCUMENT:");
  });

  it("changes nothing for a question that is not about a session", async () => {
    seed();
    const asked = await getKnowledgeBundle("Who guards the gate?");
    const plain = await getKnowledgeBundle();
    expect(asked.perQuery).toBe("");
    expect(asked.stable).toBe(plain.stable);
  });

  it("keeps the corpus byte-identical for a session question, so it stays cacheable", async () => {
    seed();
    const asked = await getKnowledgeBundle("what happened last session?");
    const plain = await getKnowledgeBundle();
    expect(asked.stable).toBe(plain.stable);
  });

  it("brings back the newest record when the corpus cap cut it out", async () => {
    seed();
    // One document larger than the whole cap: whichever the walk reads first,
    // something is cut, and the session record must survive either way.
    fs.mkdirSync(path.join(KNOWLEDGE_DIR, "Filler"), { recursive: true });
    fs.writeFileSync(path.join(KNOWLEDGE_DIR, "Filler", "Atlas.md"), "Place-Delta. ".repeat(45_000));
    const { stable, perQuery } = await getKnowledgeBundle("what happened in the last session");
    // Which file the walk reads first decides what the cap keeps, so this
    // end-to-end case checks only that the record is present either way;
    // the cut case itself is pinned below without depending on walk order.
    expect(stable + perQuery).toContain("PC-Beta found the map again.");
    expect(perQuery).toMatch(/session 42/);
  });

  const DOCS = [
    { relPath: "Sessions/Run-Beta/Session-41-2026-12-03-full.md", text: "# Session 41\nPC-Beta lost the map.\n" },
    { relPath: LATEST, text: "# Session 42\nPC-Beta found the map again.\n" },
  ];

  it("reproduces a record the cap cut out, in full", () => {
    const corpus = `### LORE SOURCE SUMMARY\n\n[SOURCE DOCUMENT: ${DOCS[0].relPath}]\n${DOCS[0].text}\n`;
    const part = folderSessionsForQuestion(DOCS, corpus, "what happened last session");
    expect(part).toContain("reproduced here in full");
    expect(part).toContain(`\n[SOURCE DOCUMENT: ${LATEST}]\n# Session 42\nPC-Beta found the map again.`);
  });

  it("treats a record kept only as a truncated prefix as cut", () => {
    const corpus = `"${LATEST}" is TRUNCATED: ...\n\n[SOURCE DOCUMENT: ${LATEST}]\n# Sess`;
    expect(folderSessionsForQuestion(DOCS, corpus, "what happened last session")).toContain(
      `\n[SOURCE DOCUMENT: ${LATEST}]\n# Session 42\nPC-Beta found the map again.`
    );
  });

  it("names a record already in the corpus without repeating it", () => {
    const corpus = DOCS.map(d => `\n[SOURCE DOCUMENT: ${d.relPath}]\n${d.text}\n`).join("");
    const part = folderSessionsForQuestion(DOCS, corpus, "what happened last session");
    expect(part).toContain(`Read it from: ${LATEST}.`);
    expect(part).not.toContain("[SOURCE DOCUMENT:");
  });
});
