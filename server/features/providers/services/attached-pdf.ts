import { describePdfFailure, extractPdfText } from "../../../platform/pdf-text";
import { pdfAsPromptText } from "../../prompt-text/index";

/**
 * An attached PDF, turned into the prompt text an adapter sends in its place.
 *
 * Every adapter but Gemini (which takes PDFs natively) extracts the text and
 * fences it with `pdfAsPromptText`; a PDF that cannot be read becomes a
 * visible note instead, so the answer says the attachment was unreadable
 * rather than ignoring it. `logTag` names the adapter in the server log; the
 * Claude Code adapter passes none and logs nothing, as it always has.
 */
export async function attachedPdfAsText(
  part: { name: string; base64: string },
  logTag?: string
): Promise<string> {
  try {
    const extracted = await extractPdfText(Buffer.from(part.base64, "base64"));
    return pdfAsPromptText(part.name, extracted);
  } catch (err) {
    if (logTag) console.error(`[${logTag}] failed to extract PDF text from ${part.name}:`, err);
    return describePdfFailure(err, part.name);
  }
}
