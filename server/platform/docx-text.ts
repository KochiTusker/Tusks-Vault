// The one place in the server that turns a Word document into text, beside
// pdf-text.ts for PDFs. The lore reader (and through it the forge) and Discord
// attachments call it, so a .docx reads the same wherever it arrives. The
// standalone scripts/lore-forge.mjs and lore-compare.mjs still read Word files
// on their own. No size cap or timeout of its own yet: Discord applies its
// attachment timeout around the call.

import { createRequire } from "module";

const require = createRequire(import.meta.url);
const mammoth = require("mammoth");

/** The document's raw text, as mammoth extracts it (no formatting). */
export async function extractDocxText(buffer: Buffer): Promise<string> {
  const result = await mammoth.extractRawText({ buffer });
  return result.value;
}
