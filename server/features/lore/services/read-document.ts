// Turning one lore file into text, by its extension. The folder reader
// (loader.ts) and the forge both read lore files through this, so a format
// reads the same on either path. A format not listed reads as "", which the
// folder reader skips.

import fs from "fs";
import path from "path";
import { extractPdfText } from "../../../platform/pdf-text";
import { extractDocxText } from "../../../platform/docx-text";

/** Extensions readDocumentText() can actually read, and so the folder
 *  reader (readFolderDocuments in loader.ts) ingests. Anything else is
 *  listed for visibility but contributes nothing to a prompt — and must not
 *  be counted as though it did. */
export const INGESTIBLE_EXTENSIONS = new Set([
  ".pdf",
  ".docx",
  ".txt",
  ".md",
  ".markdown",
  ".json",
  ".yaml",
  ".yml",
  ".csv",
  ".tsv",
  ".html",
  ".htm",
  ".rtf",
]);

export function isIngestible(relPath: string): boolean {
  return INGESTIBLE_EXTENSIONS.has(path.extname(relPath).toLowerCase());
}

export async function readDocumentText(absPath: string): Promise<string> {
  const ext = path.extname(absPath).toLowerCase();
  if (ext === ".pdf") {
    const buffer = fs.readFileSync(absPath);
    return await extractPdfText(buffer);
  } else if (ext === ".docx") {
    const buffer = fs.readFileSync(absPath);
    return await extractDocxText(buffer);
  } else if ([".txt", ".md", ".markdown", ".json", ".yaml", ".yml", ".csv", ".tsv"].includes(ext)) {
    return fs.readFileSync(absPath, "utf-8");
  } else if ([".html", ".htm"].includes(ext)) {
    const raw = fs.readFileSync(absPath, "utf-8");
    return raw
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  } else if (ext === ".rtf") {
    const raw = fs.readFileSync(absPath, "utf-8");
    return raw
      .replace(/\\par[d]?/g, "\n")
      .replace(/\{\\\*[^{}]*\}/g, "")
      .replace(/\\[a-zA-Z]+-?\d*\s?/g, "")
      .replace(/[{}]/g, "")
      .replace(/\\'[0-9a-fA-F]{2}/g, "")
      .trim();
  }
  return "";
}
