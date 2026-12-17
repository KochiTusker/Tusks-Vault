// A Word attachment: read through the shared Word reader, cut to the same
// length as any extracted text, and abandoned (with a note in the prompt) if
// extraction outlives the timeout every attachment gets.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PDF_TIMEOUT_MS } from "../../../platform/pdf-text";

const docx = vi.hoisted(() => ({ impl: async (_b: Buffer): Promise<string> => "" }));
vi.mock("../../../platform/docx-text", () => ({ extractDocxText: (b: Buffer) => docx.impl(b) }));

const realFetch = globalThis.fetch;
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

let parseDiscordAttachments: typeof import("./attachments").parseDiscordAttachments;
beforeEach(async () => {
  globalThis.fetch = vi.fn(async () => new Response(Buffer.from("PK fake docx"), { status: 200 })) as never;
  ({ parseDiscordAttachments } = await import("./attachments"));
});
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.useRealTimers();
});

const textOf = (parts: Awaited<ReturnType<typeof parseDiscordAttachments>>) =>
  parts.map(p => (p.type === "text" ? p.text : `<${p.type}>`)).join("\n");

describe("attachment ingest — Word documents", () => {
  it("reads the document's text through the shared Word reader", async () => {
    let seen: Buffer | null = null;
    docx.impl = async b => ((seen = b), "PC-Alpha keeps the ledger.");
    const parts = await parseDiscordAttachments([{ url: "https://cdn.example/l.docx", name: "l.docx", contentType: DOCX }]);
    expect(textOf(parts)).toBe("Context from DOCX l.docx:\nPC-Alpha keeps the ledger.");
    expect(seen?.toString()).toBe("PK fake docx");
  });

  it("cuts the text at 30,000 characters, like every extracted attachment", async () => {
    docx.impl = async () => "x".repeat(30_005);
    const parts = await parseDiscordAttachments([{ url: "https://cdn.example/l.docx", name: "l.docx", contentType: DOCX }]);
    expect(textOf(parts)).toBe(`Context from DOCX l.docx:\n${"x".repeat(30_000)}`);
  });

  it("gives up on an extraction that outlives the timeout, and says so in the prompt", async () => {
    vi.useFakeTimers();
    docx.impl = () => new Promise<string>(() => {});
    const pending = parseDiscordAttachments([{ url: "https://cdn.example/l.docx", name: "l.docx", contentType: DOCX }]);
    await vi.advanceTimersByTimeAsync(PDF_TIMEOUT_MS + 1);
    expect(textOf(await pending)).toBe("(Attachment l.docx could not be read)");
  });
});
