// Lore used by the characterisation suites. Placeholder tokens only
// (PC-Alpha, Place-Delta, Order-Kappa), never a real name.

/** A lore folder: a few large documents, one heading per subject, as a
 *  campaign folder usually is. */
export const LORE_FILES: Record<string, string> = {
  "characters.md": [
    "# Characters",
    "",
    "## PC-Alpha",
    "PC-Alpha guards the gate of Place-Delta and distrusts PC-Beta.",
    "",
    "## PC-Beta",
    "PC-Beta serves the Order-Kappa and once lost a fight to a goose.",
    "",
    "## PC-Gamma",
    "PC-Gamma is a merchant who wants to rule Place-Delta.",
    "",
  ].join("\n"),
  "places/place-delta.md": [
    "---",
    "entities:",
    "  - name: Place-Delta",
    "    type: location",
    "    aliases: [the river town]",
    "---",
    "# Place-Delta",
    "A river town with one gate. The flood of the third year changed its rulers.",
    "",
  ].join("\n"),
  "sessions/Session 2.md": [
    "# Session 2",
    "The party reached Place-Delta. PC-Alpha argued with PC-Beta at the gate.",
    "",
  ].join("\n"),
  "notes.txt": "Order-Kappa meets at dusk.\n",
};

/** An Obsidian vault: one note per subject, frontmatter and wikilinks, plus
 *  scaffolding the reader must skip. */
export const VAULT_NOTES: Record<string, string> = {
  "People/PC-Beta.md": [
    "---",
    "type: character",
    "aliases: [the goose loser]",
    "affiliations: [\"[[Order-Kappa]]\"]",
    "---",
    "# PC-Beta",
    "Serves [[Order-Kappa|the Order]] and lives in [[Places/Place-Delta]].",
    "> [!note] Lost a fight to a goose.",
    "",
  ].join("\n"),
  "People/PC-Alpha.md": [
    "---",
    "type: character",
    "related: [\"[[PC-Beta]]\"]",
    "---",
    "# PC-Alpha",
    "Guards the gate of [[Places/Place-Delta|Place-Delta]].",
    "",
  ].join("\n"),
  "Places/Place-Delta.md": [
    "---",
    "type: location",
    "---",
    "# Place-Delta",
    "A river town with one gate.",
    "",
  ].join("\n"),
  "Factions/Order-Kappa.md": "# Order-Kappa\nA quiet order that meets at dusk.\n",
  "Sessions/Session 3.md": "# Session 3\nThe party left Place-Delta by boat.\n",
  "Sessions/Session 4.md": "# Session 4\nPC-Alpha returned to the gate alone.\n",
  "Templates/NPC template.md": "# {{name}}\nNot lore.\n",
  "CLAUDE.md": "Navigation guide, not lore.\n",
};

/** A vault too large to send whole, so the mapped read actually maps: the
 *  small vault above plus forty generated notes of about 4 KB each. */
export function largeVault(): Record<string, string> {
  const notes: Record<string, string> = { ...VAULT_NOTES };
  for (let i = 1; i <= 40; i++) {
    const id = String(i).padStart(2, "0");
    const para = `Token-${id} keeps ledger page ${id} of the Order-Kappa archive at Place-Delta. `;
    notes[`Ledger/Token-${id}.md`] = `---\ntype: other\n---\n# Token-${id}\n${para.repeat(48)}\n`;
  }
  return notes;
}

/**
 * Build a minimal but genuinely valid single-page PDF containing `body`.
 *
 * Written by hand rather than committed as a binary fixture: a checked-in PDF
 * is an opaque blob nobody can review in a diff, and carries whatever metadata
 * the tool that produced it felt like embedding. This is ~20 lines of the
 * format's simplest legal form, and every byte of it is readable here. Shared
 * by the goldens and server/platform/pdf-text.test.ts.
 */
export function makePdf(body: string): Buffer {
  const objects = [
    "1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj",
    "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj",
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>endobj",
    "4 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj",
  ];
  const stream = `BT /F1 24 Tf 72 700 Td (${body}) Tj ET`;
  objects.push(`5 0 obj<</Length ${stream.length}>>stream\n${stream}\nendstream endobj`);
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += `${obj}\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, "latin1");
}
