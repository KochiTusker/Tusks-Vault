// Characterisation: what the two lore readers hand the prompt, byte for byte.
//
// The answer golden covers the trunk with small markdown lore. This suite pins
// the parts of reading it never reaches, so the step that merges the lore
// readers can prove it changed nothing:
//   - every format the folder source reads (PDF, Word, HTML, RTF, plain text,
//     data files) and the ones it lists but does not read
//   - the folder source over its 500,000-character cap: cut on a document
//     boundary, with the left-out documents named
//   - one folder document larger than the cap: a prefix, flagged as truncated
//   - the whole-vault read over the same cap, which today behaves differently
//     (it keeps the note that crosses the cap, lists it, and slices mid-note)
//   - both caps at their exact edge, so an off-by-one or a cap that starts
//     counting the header fails
//   - document order: the folder walk is depth-first in listing order, the
//     vault walk sorts paths, and `data-old.md` beside `data/` tells them apart
// Big outputs are pinned by length, head, tail, SHA-256 and the list of
// document markers with their offsets, rather than stored.
// Not pinned: the 5,000-file walk limit (too slow to build for a unit test).
//
// Re-record only for a deliberate behaviour change:
//   UPDATE_GOLDEN=1 npx vitest run server/__golden__/lore-read.golden.test.ts
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getKnowledgeBundle, listKnowledgeFiles, KB_CHAR_LIMIT } from "../features/lore/services/loader";
import { buildFullVaultKnowledge } from "../features/lore/services/obsidian/source";
import { extractPdfText } from "../platform/pdf-text";
import { makePdf } from "./fixtures";
import { REPO_ROOT, flatten } from "./surface-scan";

vi.spyOn(console, "log").mockImplementation(() => {});
vi.spyOn(console, "warn").mockImplementation(() => {});
vi.spyOn(console, "error").mockImplementation(() => {});

// jszip is mammoth's own dependency; resolve it from mammoth so the test uses
// the copy the reader uses. It is also a dev dependency, for its types.
const requireHere = createRequire(import.meta.url);
const JSZip = createRequire(requireHere.resolve("mammoth"))("jszip") as typeof import("jszip");

const GOLDEN = path.join(REPO_ROOT, "server", "__golden__", "lore-read.golden.json");
const LORE = process.env.TUSKS_VAULT_LORE_PATH!;
const VAULT = path.join(process.env.TUSKS_VAULT_TEST_SANDBOX!, "vault-over-cap");

function resetLore(files: Record<string, string | Buffer>): void {
  fs.rmSync(LORE, { recursive: true, force: true });
  fs.mkdirSync(LORE, { recursive: true });
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(LORE, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, body);
  }
}

/** A minimal Word document: two paragraphs. Built here, not committed, so no
 *  binary with authoring metadata enters the repository. jszip is mammoth's
 *  own dependency, so it is present wherever the reader is. */
async function makeDocx(paragraphs: string[]): Promise<Buffer> {
  const zip = new JSZip();
  const date = new Date("2026-01-01T00:00:00Z");
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    { date },
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    { date },
  );
  zip.file(
    "word/document.xml",
    '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join("") +
      "</w:body></w:document>",
    { date },
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

/** Deterministic filler of an exact length, placeholder tokens only. */
function filler(tag: string, length: number): string {
  const unit = `${tag} is entry text for the Order-Kappa ledger. `;
  // Ends in "." so the vault reader's trim() keeps the exact length.
  return unit.repeat(Math.ceil(length / unit.length)).slice(0, length - 1) + ".";
}

/** The characters a document block adds around its body. */
const blockOverhead = (name: string): number => `\n[SOURCE DOCUMENT: ${name}]\n`.length + 1;

function pinBig(text: string) {
  const markers = [...text.matchAll(/\n\[SOURCE DOCUMENT: ([^\]]+)\]\n/g)].map((m) => `${m.index} ${m[1]}`);
  return {
    length: text.length,
    sha256: createHash("sha256").update(text).digest("hex"),
    markers,
    head: text.slice(0, 1200),
    tail: text.slice(-300),
  };
}

const pinBundle = (b: { stable: string; perQuery: string; meta: unknown }) => ({ stable: pinBig(b.stable), perQuery: b.perQuery, meta: b.meta });

function writeVault(notes: Record<string, string>): void {
  fs.rmSync(VAULT, { recursive: true, force: true });
  for (const [rel, body] of Object.entries(notes)) {
    fs.mkdirSync(path.dirname(path.join(VAULT, rel)), { recursive: true });
    fs.writeFileSync(path.join(VAULT, rel), body, "utf8");
  }
}

const deep = (n: number, file: string): string => [...Array.from({ length: n }, (_, i) => `d${i + 1}`), file].join("/");

const recorded: Record<string, unknown> = {};
/** Every test above "matches the recorded golden" records one entry. */
const TESTS_THAT_RECORD = 12;

describe("lore read golden", () => {
  beforeAll(async () => {
    // Pay the PDF parser's cold load here, under the hook timeout (see pdf-text.test).
    await extractPdfText(makePdf("warm up the parser")).catch(() => undefined);
  }, 120_000);

  it("folder source, every format", async () => {
    resetLore({
      "characters.md": "# Characters\nPC-Alpha guards the gate of Place-Delta.\n",
      // Order: the walk visits data/ before data-old.md; a path sort would not.
      "data-old.md": "Older ledger notes for Token-02.\n",
      "chronicle.markdown": "PC-Gamma bought the mill.\n",
      "tides.yml": "flood: third year\n",
      // Uppercase only in the extension: Linux lists by byte and Windows
      // without case, so an uppercase name would sort differently on each.
      "zz-loud.MD": "UPPERCASE EXTENSIONS ARE READ.\n",
      "scans/zz-scan2.PDF": makePdf("PC-Gamma signed the deed"),
      "scans/broken.pdf": Buffer.from("%PDF-1.4 this is not a real pdf"),
      "sessions/broken.docx": Buffer.from("PK not a real word file"),
      "pages/entity.html": "<p>PC-Alpha &amp; PC-Beta &lt;together&gt;</p>",
      // Capitalised: the top-level skip ignores case.
      "Logs/vault.md": "A top-level logs folder is the app's own, never lore.\n",
      "sub/logs/kept.md": "A nested logs folder is lore.\n",
      ".dotdir/hidden.md": "Dot folders are skipped.\n",
      "forged/.forged-by-tusks-vault": "",
      "forged/note.md": "A forged vault is skipped.\n",
      "Transcripts/.tusks-not-lore": "",
      "Transcripts/session.md": "Cleaned transcripts are skipped.\n",
      [deep(8, "deep8.md")]: "Eight folders down is read.\n",
      [deep(9, "deep9.md")]: "Nine folders down is not.\n",
      "tusks-lore.json": "{}",
      "lore_gaps.json": "[]",
      "clarifications.json": "[]",
      "clarifications.embeddings.json": "{}",
      "glossary.json": "{}",
      "speakers.json": "{}",
      "tusks-vault.log": "log line\n",
      "notes.txt": "Order-Kappa meets at dusk.\n",
      "data/ledger.json": '{"entries":[{"token":"Token-01","holder":"PC-Beta"}]}\n',
      "data/roster.csv": "name,role\nPC-Alpha,guard\nPC-Gamma,merchant\n",
      "data/roster.tsv": "name\trole\nPC-Beta\tservant\n",
      "data/tides.yaml": "tide: high\nmoon: silver\n",
      "pages/river.html":
        "<html><head><style>p{color:red}</style><script>alert(1)</script></head>" +
        "<body><h1>Place-Delta</h1><p>A river   town with\none gate.</p></body></html>",
      "pages/old.htm": "<p>The <b>flood</b> of the third year.</p>",
      "letters/oath.rtf":
        "{\\rtf1\\ansi{\\fonttbl\\f0\\fswiss Helvetica;}{\\*\\generator Writer;}\\f0\\pard PC-Gamma swore the oath.\\par Signed at dusk.\\'e9}",
      "scans/map.pdf": makePdf("PC-Beta drew the map of Place-Delta"),
      "sessions/Session 3.docx": await makeDocx(["Session 3", "PC-Alpha lost the key to Place-Delta."]),
      "art/portrait.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      "backup.zip": Buffer.from("PK"),
      "README.md": "Put your lore here.\n",
      "_ignored.md": "Underscore files are not lore.\n",
      ".hidden.md": "Dotfiles are not lore.\n",
      "empty.md": "",
    });
    const bundle = await getKnowledgeBundle("Who guards the gate?");
    const listed = listKnowledgeFiles()
      // Sizes only for files written byte for byte here; a .docx's size is
      // jszip's container, not the reader's behaviour.
      .map((f) => ({ name: f.name.split(path.sep).join("/"), size: f.name.endsWith(".docx") ? f.size > 0 : f.size, indexed: f.indexed }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    recorded[expect.getState().currentTestName!] = { bundle, listed };
  }, 120_000);

  it("folder source over the cap, cut on a document boundary", async () => {
    const third = Math.floor(KB_CHAR_LIMIT * 0.4);
    resetLore({
      "a-first.md": filler("Token-01", third),
      "b-second.md": filler("Token-02", third),
      "c-third.md": filler("Token-03", third),
      "d-small.md": "PC-Alpha guards the gate.\n",
    });
    const bundle = await getKnowledgeBundle();
    recorded[expect.getState().currentTestName!] = pinBundle(bundle);
  });

  it("folder source at exactly the cap keeps everything", async () => {
    const small = "PC-Alpha guards the gate.\n";
    const a = KB_CHAR_LIMIT - blockOverhead("a.md") - blockOverhead("b.md") - small.length;
    resetLore({ "a.md": filler("Token-04", a), "b.md": small });
    const bundle = await getKnowledgeBundle();
    recorded[expect.getState().currentTestName!] = pinBundle(bundle);
  });

  it("folder source one character over the cap drops the last document", async () => {
    const small = "PC-Alpha guards the gate!!\n";
    const a = KB_CHAR_LIMIT - blockOverhead("a.md") - blockOverhead("b.md") - small.length + 1;
    resetLore({ "a.md": filler("Token-05", a), "b.md": small });
    const bundle = await getKnowledgeBundle();
    recorded[expect.getState().currentTestName!] = pinBundle(bundle);
  });

  it("folder source, first document ends exactly at the cap", async () => {
    resetLore({ "a.md": filler("Token-06", KB_CHAR_LIMIT - blockOverhead("a.md")), "b.md": "PC-Beta serves the Order-Kappa.\n" });
    const bundle = await getKnowledgeBundle();
    recorded[expect.getState().currentTestName!] = pinBundle(bundle);
  });

  it("folder source, a later document larger than the cap is left out whole", async () => {
    resetLore({ "a-small.md": "PC-Alpha guards the gate.\n", "b-huge.md": filler("Token-07", KB_CHAR_LIMIT + 10) });
    const bundle = await getKnowledgeBundle();
    recorded[expect.getState().currentTestName!] = pinBundle(bundle);
  });

  it("folder source, a lone document larger than the cap", async () => {
    resetLore({ "huge.md": filler("Token-08", KB_CHAR_LIMIT + 50_000) });
    recorded[expect.getState().currentTestName!] = pinBundle(await getKnowledgeBundle());
  });

  it("folder source, one document larger than the cap", async () => {
    resetLore({ "huge.md": filler("Token-09", KB_CHAR_LIMIT + 50_000), "z-after.md": "PC-Beta serves the Order-Kappa.\n" });
    const bundle = await getKnowledgeBundle();
    recorded[expect.getState().currentTestName!] = pinBundle(bundle);
  });

  it("whole Obsidian vault over the cap", () => {
    writeVault({
      "People/PC-Alpha.md": `# PC-Alpha\n${filler("Token-11", 200_000)}\n`,
      "People/PC-Beta.md": `# PC-Beta\n${filler("Token-12", 200_000)}\n`,
      "Places/Place-Delta.md": `# Place-Delta\n${filler("Token-13", 200_000)}\n`,
      "Places/Place-Echo.md": "# Place-Echo\nA quiet harbour.\n",
    });
    recorded[expect.getState().currentTestName!] = pinBundle(buildFullVaultKnowledge(VAULT));
  });

  it("whole Obsidian vault at exactly the cap reads one note more", () => {
    // Three notes fill the cap exactly; the read only stops once the text is
    // OVER it, so the fourth note is still listed (and sliced away).
    const each = (n: string) => Math.floor(KB_CHAR_LIMIT / 3) - blockOverhead(n);
    const a = each("A/one.md");
    const b = each("A/two.md");
    const c = KB_CHAR_LIMIT - (a + blockOverhead("A/one.md")) - (b + blockOverhead("A/two.md")) - blockOverhead("A/three.md");
    writeVault({ "A/one.md": filler("Token-21", a), "A/two.md": filler("Token-22", b), "A/three.md": filler("Token-23", c), "B/four.md": "A fourth note." });
    const bundle = buildFullVaultKnowledge(VAULT);
    expect(bundle.meta.notesIncluded).toBe(4); // guards the fixture arithmetic
    recorded[expect.getState().currentTestName!] = pinBundle(bundle);
  });

  it("whole Obsidian vault one character over the cap stops there", () => {
    const a = KB_CHAR_LIMIT - blockOverhead("A/one.md") + 1;
    writeVault({ "A/one.md": filler("Token-24", a), "B/four.md": "A later note." });
    recorded[expect.getState().currentTestName!] = pinBundle(buildFullVaultKnowledge(VAULT));
  });

  it("whole Obsidian vault orders notes by path", () => {
    writeVault({ "data/ledger.md": "Ledger note.", "data-old.md": "Old note.", "Zeta.md": "Zeta note.", "alpha.md": "Alpha note." });
    recorded[expect.getState().currentTestName!] = buildFullVaultKnowledge(VAULT);
  });

  afterAll(() => {
    // Write only a complete recording: a test that threw would otherwise be
    // saved as a smaller golden.
    if (process.env.UPDATE_GOLDEN !== "1") return;
    if (Object.keys(recorded).length !== TESTS_THAT_RECORD) {
      throw new Error(`recorded ${Object.keys(recorded).length} of ${TESTS_THAT_RECORD} entries; golden not written`);
    }
    fs.writeFileSync(GOLDEN, `${JSON.stringify(recorded, null, 2)}\n`, "utf8");
  });

  it("matches the recorded golden", () => {
    if (process.env.UPDATE_GOLDEN === "1") return;
    const pinned = JSON.parse(fs.readFileSync(GOLDEN, "utf8")) as Record<string, unknown>;
    const got = JSON.parse(JSON.stringify(recorded)) as Record<string, unknown>;
    expect(Object.keys(got)).toEqual(Object.keys(pinned));
    for (const name of Object.keys(pinned)) expect(flatten(got[name]), name).toEqual(flatten(pinned[name]));
  });
});
