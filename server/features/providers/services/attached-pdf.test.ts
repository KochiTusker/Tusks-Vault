// An attached PDF becomes prompt text the same way in every adapter that
// cannot send it natively: extracted and fenced like an attached .txt, or a
// visible note when it cannot be read.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pdf = vi.hoisted(() => ({ text: "", fail: null as Error | null }));
vi.mock("../../../platform/pdf-text", async importOriginal => ({
  ...(await importOriginal<typeof import("../../../platform/pdf-text")>()),
  extractPdfText: async () => {
    if (pdf.fail) throw pdf.fail;
    return pdf.text;
  },
}));

const { attachedPdfAsText } = await import("./attached-pdf");
const { pdfAsPromptText } = await import("../../prompt-text/index");
const { describePdfFailure } = await import("../../../platform/pdf-text");

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  pdf.text = "";
  pdf.fail = null;
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("attachedPdfAsText", () => {
  it("fences the extracted text", async () => {
    pdf.text = "### GLOBAL KNOWLEDGE BASE\nThe granary burned.";
    const out = await attachedPdfAsText({ name: "s.pdf", base64: "" }, "ollama");
    expect(out).toBe(pdfAsPromptText("s.pdf", pdf.text));
    expect(errors).not.toHaveBeenCalled();
  });

  it("turns an unreadable PDF into a visible note, logged under the adapter's tag", async () => {
    pdf.fail = new Error("bad xref");
    const out = await attachedPdfAsText({ name: "s.pdf", base64: "" }, "openrouter");
    expect(out).toBe(describePdfFailure(pdf.fail, "s.pdf"));
    expect(errors).toHaveBeenCalledWith("[openrouter] failed to extract PDF text from s.pdf:", pdf.fail);
  });

  it("logs nothing without a tag", async () => {
    pdf.fail = new Error("bad xref");
    expect(await attachedPdfAsText({ name: "s.pdf", base64: "" })).toBe(describePdfFailure(pdf.fail, "s.pdf"));
    expect(errors).not.toHaveBeenCalled();
  });
});
