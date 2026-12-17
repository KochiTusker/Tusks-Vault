// The list of readable extensions and the reader's own switch must agree: an
// extension listed as ingestible but with no branch would be counted as lore
// in the dashboard and contribute nothing to a prompt.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("../../../platform/docx-text", () => ({ extractDocxText: async () => "word text" }));
vi.mock("../../../platform/pdf-text", async importOriginal => ({
  ...(await importOriginal<typeof import("../../../platform/pdf-text")>()),
  extractPdfText: async () => "pdf text",
}));

const { INGESTIBLE_EXTENSIONS, readDocumentText } = await import("./read-document");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tusks-read-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("readDocumentText", () => {
  it("reads text from every extension it lists as ingestible", async () => {
    for (const ext of INGESTIBLE_EXTENSIONS) {
      const file = path.join(dir, `note${ext}`);
      fs.writeFileSync(file, ext === ".rtf" ? "{\\rtf1 lore text}" : "<p>lore text</p>");
      expect(await readDocumentText(file), ext).not.toBe("");
    }
  });

  it("reads nothing from an extension it does not list", async () => {
    const file = path.join(dir, "art.png");
    fs.writeFileSync(file, "not lore");
    expect(await readDocumentText(file)).toBe("");
  });
});
