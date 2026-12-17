// search_lore lists the documents a question would actually be answered
// from. A folder read carries them in its corpus and, for a question about a
// session, adds per question a record the corpus cap cut out; a mapped read
// carries them per question only. Both halves count, each name once.
import { describe, expect, it, vi } from "vitest";
import type { PairedClient } from "./auth";

const bundle = vi.hoisted(() => ({ stable: "", perQuery: "" }));

vi.mock("../../lore/index", async importOriginal => ({
  ...(await importOriginal<typeof import("../../lore/index")>()),
  getKnowledgeBundle: async () => ({
    ...bundle,
    meta: { mode: "full", notesTotal: 3, notesIncluded: 3, bytesIncluded: 1 },
  }),
}));
vi.mock("../../campaign-memory/index", async importOriginal => ({
  ...(await importOriginal<typeof import("../../campaign-memory/index")>()),
  getRelevantClarifications: async () => [],
}));

const { findTool } = await import("./tools");
const ctx = { client: { surface: "mcp" } as PairedClient };
const documents = async () => {
  const res = await findTool("search_lore")!.handler({ query: "what happened last session" }, ctx);
  const body = (res.content as Array<{ text: string }>)[0].text;
  return body.split("\n").filter(l => l.startsWith("  - ")).map(l => l.slice(4));
};

describe("search_lore", () => {
  it("lists the corpus and a session record added for the question, each once", async () => {
    bundle.stable = "\n[SOURCE DOCUMENT: Places.md]\nx\n\n[SOURCE DOCUMENT: Sessions/Session 41.md]\ny\n";
    bundle.perQuery = "\n\n### SESSIONS THIS QUESTION ASKS ABOUT\n\n[SOURCE DOCUMENT: Sessions/Session 42.md]\nz\n" +
      "\n[SOURCE DOCUMENT: Places.md]\nx\n";
    expect(await documents()).toEqual(["Places.md", "Sessions/Session 41.md", "Sessions/Session 42.md"]);
  });

  it("lists a mapped read's selected notes, the map itself naming none", async () => {
    bundle.stable = "### VAULT MAP\n\n- People/PC-Beta.md [character] — serves the Order\n";
    bundle.perQuery = "\n\n### NOTES RETRIEVED FOR THIS QUESTION\n\n[SOURCE DOCUMENT: People/PC-Beta.md]\nz\n";
    expect(await documents()).toEqual(["People/PC-Beta.md"]);
  });
});
