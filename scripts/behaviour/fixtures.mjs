// Lore the behaviour harness asks about. Placeholder tokens only (PC-Alpha,
// Place-Delta, Order-Kappa), never a real name.
//
// Deliberately a copy of the shape of server/__golden__/fixtures.ts rather
// than an import of it: the harness must run unchanged against any commit,
// including ones where the refactor has moved that file, so it depends on
// nothing inside the code it is checking.

export const LORE_FILES = {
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

export const VAULT_NOTES = {
  "People/PC-Beta.md": [
    "---",
    "type: character",
    "aliases: [the goose loser]",
    'affiliations: ["[[Order-Kappa]]"]',
    "---",
    "# PC-Beta",
    "Serves [[Order-Kappa|the Order]] and lives in [[Places/Place-Delta]].",
    "> [!note] Lost a fight to a goose.",
    "",
  ].join("\n"),
  "People/PC-Alpha.md": [
    "---",
    "type: character",
    'related: ["[[PC-Beta]]"]',
    "---",
    "# PC-Alpha",
    "Guards the gate of [[Places/Place-Delta|Place-Delta]].",
    "",
  ].join("\n"),
  "Places/Place-Delta.md": "# Place-Delta\nA river town with one gate.\n",
  "Factions/Order-Kappa.md": "# Order-Kappa\nMeets at dusk in Place-Delta.\n",
  "Templates/Character.md": "# {{title}}\nTemplate scaffolding the reader skips.\n",
};

/** A vault larger than the mapped-mode budget, so the map is used. */
export function largeVault() {
  const notes = { ...VAULT_NOTES };
  for (let i = 1; i <= 40; i++) {
    const n = String(i).padStart(2, "0");
    notes[`Ledger/Token-${n}.md`] = [
      `# Token-${n}`,
      `Token-${n} is entry ${n} of the Order-Kappa ledger.`,
      ...Array.from({ length: 60 }, (_, k) => `Line ${k} of the ledger entry for Token-${n}, kept for size.`),
      "",
    ].join("\n");
  }
  return notes;
}
