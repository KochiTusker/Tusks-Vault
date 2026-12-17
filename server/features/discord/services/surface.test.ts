// The Discord surface's failure path: a reply that throws writes a diagnostic
// bundle through the reporter the boot hands in, and the channel gets the
// generic, channel-safe error. The reporter is passed in rather than imported
// (see DiscordHandlerDeps), so this pins that the hand-over still reaches it.
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const client = Object.assign(new EventEmitter(), { user: { id: "bot-1" } });

vi.mock("./client", () => ({ discordClient: client }));
const ask = vi.hoisted(() => vi.fn());
// The surface reaches the answer feature only through its entry point, so the
// entry point is what is faked.
vi.mock("../../answer/index", async () => ({
  answerGate: () => ({ allowed: true }),
  ask,
  collapseCitations: (await vi.importActual<typeof import("../../answer/index")>("../../answer/index")).collapseCitations,
}));
vi.mock("../../providers/services/registry", () => ({ chatSafeError: () => "Something went wrong answering that." }));

const { registerDiscordHandlers, splitForDiscord, formatForDiscord } = await import("./surface");

function message(content: string) {
  const replies: string[] = [];
  return {
    replies,
    author: { bot: false, id: "u1", tag: "PC-Alpha#0001" },
    mentions: { has: () => true },
    guild: { id: "g1" },
    content,
    attachments: { size: 0, values: () => [][Symbol.iterator]() },
    channel: { sendTyping: async () => {} },
    reply: async (text: string) => {
      replies.push(text);
    },
  };
}

describe("Discord surface", () => {
  beforeEach(() => {
    client.removeAllListeners();
    ask.mockReset();
    ask.mockRejectedValue(new Error("model unreachable"));
  });
  afterEach(() => vi.restoreAllMocks());

  it("answers a mention with the trunk's reply, the mention stripped", async () => {
    ask.mockResolvedValue({ answered: true, text: "PC-Alpha guards it." });
    const reportFailure = vi.fn(async () => undefined);
    registerDiscordHandlers({ reportFailure });
    const m = message("<@bot-1> who guards the gate?");
    client.emit("messageCreate", m);
    await vi.waitFor(() => expect(m.replies).toEqual(["PC-Alpha guards it."]));
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ text: "who guards the gate?", surface: "discord" }));
    expect(reportFailure).not.toHaveBeenCalled();
  });

  it("hands the failure to the reporter it was given and sends the channel-safe error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reportFailure = vi.fn(async () => undefined);
    registerDiscordHandlers({ reportFailure });
    const m = message("<@bot-1> who guards the gate?");
    client.emit("messageCreate", m);
    await vi.waitFor(() => expect(m.replies).toHaveLength(1));
    expect(reportFailure).toHaveBeenCalledWith("discord reply error: model unreachable");
    expect(m.replies).toEqual(["Something went wrong answering that."]);
  });

  it("still replies when the reporter itself fails, asynchronously or not", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reporters = [
      async () => Promise.reject(new Error("disk full")),
      () => {
        throw new Error("disk full");
      },
    ];
    for (const reportFailure of reporters) {
      client.removeAllListeners();
      registerDiscordHandlers({ reportFailure });
      const m = message("<@bot-1> who guards the gate?");
      client.emit("messageCreate", m);
      await vi.waitFor(() => expect(m.replies).toEqual(["Something went wrong answering that."]));
    }
  });
});

// The reply that prompted this: a recap of one session record, citing the
// same file after every bullet in inline code. It ran past 2000 characters,
// was cut at exactly 2000, and the second message opened mid-citation with a
// lone backtick that turned the rest of it into one grey code block.
const CITE = "`[Sessions/Run-Alpha/Session-01-2026-11-12-full.docx]`";
const RECAP = [
  `The most recent recorded session took place on 12 November 2026 ${CITE}.`,
  "",
  "Key events from this session include:",
  "",
  ...Array.from({ length: 9 }, (_, i) =>
    `* **Event ${i + 1}:** PC-Alpha and PC-Beta crossed Place-Delta, argued at the gate, and ` +
      `left with the ledger of the Order-Kappa under one arm ${CITE}. They came back for the ` +
      `second ledger at dusk ${CITE}.`
  ),
].join("\n");

const ticksBalanced = (s: string) => (s.match(/`/g) ?? []).length % 2 === 0;

describe("Discord reply formatting", () => {
  beforeEach(() => client.removeAllListeners());

  it("gathers repeated citations into one sources line at the end", () => {
    const out = formatForDiscord(RECAP);
    expect(out.match(/Session-01-2026-11-12-full\.docx/g)).toHaveLength(1);
    expect(out.endsWith("\n\n-# Sources: `Sessions/Run-Alpha/Session-01-2026-11-12-full.docx`")).toBe(true);
    expect(out).toContain("took place on 12 November 2026.");
    expect(out).toContain("under one arm. They came back");
    expect(ticksBalanced(out)).toBe(true);
  });

  it("leaves a reply with no citations exactly as it was", () => {
    const plain = "PC-Alpha guards the gate. [chuckles darkly] [D&D 5e]";
    expect(formatForDiscord(plain)).toBe(plain);
  });

  it("lists each source once, in the order first cited", () => {
    const out = formatForDiscord("A [b.md]. B [a.md] and [clarification: c-1]. C [b.md].");
    expect(out).toBe("A. B. C." + "\n\n-# Sources: `b.md`, `a.md`, `clarification: c-1`");
  });

  it("touches only the citations: code, links and spacing elsewhere stay as written", () => {
    const fence = "```py\nx = {'a' : 1}   # [a.md]\narr[i.md]\n```";
    const text = `Meet at 10 :30 [a.md].\n${fence}\nSee [readme.md](https://example.org) and \`[b.md] trailing\`.`;
    const out = formatForDiscord(text);
    expect(out).toContain(fence);
    expect(out).toContain("Meet at 10 :30.");
    expect(out).toContain("See [readme.md](https://example.org) and `[b.md] trailing`.");
    expect(out.endsWith("-# Sources: `a.md`")).toBe(true);
  });

  it("removes a run of citations as one, and a bullet that held only citations", () => {
    expect(formatForDiscord("Claim `[a.md]`, `[b.md]`.\n- [c.md]\n- Real point [a.md] and [c.md]."))
      .toBe("Claim.\n- Real point.\n\n-# Sources: `a.md`, `b.md`, `c.md`");
  });

  it("keeps a bullet that starts with a citation and says more", () => {
    expect(formatForDiscord("- [Sessions/12.md] The party went north.\r\n1. [a.md]: first\n2. second"))
      .toBe("- The party went north.\r\n1.: first\n2. second\n\n-# Sources: `Sessions/12.md`, `a.md`");
  });

  it("removes an Oxford-comma list of citations as one", () => {
    expect(formatForDiscord("Recorded in [a.md], [b.md], AND [c.md]."))
      .toBe("Recorded in.\n\n-# Sources: `a.md`, `b.md`, `c.md`");
  });

  it("does not read a line of inline triple-backtick code as a fence", () => {
    const text = "```inline``` b\n" + "w ".repeat(1100);
    const chunks = splitForDiscord(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0].endsWith("\n```")).toBe(false);
    expect(chunks[1].startsWith("```")).toBe(false);
  });

  it("sends the recap as messages that each render on their own", async () => {
    const before = RECAP.length;
    expect(before).toBeGreaterThan(2000);
    ask.mockResolvedValue({ answered: true, text: RECAP });
    registerDiscordHandlers({ reportFailure: vi.fn(async () => undefined) });
    const m = message("<@bot-1> what happened in the last session");
    client.emit("messageCreate", m);
    await vi.waitFor(() => expect(m.replies.length).toBeGreaterThan(0));
    for (const reply of m.replies) {
      expect(reply.length).toBeLessThanOrEqual(2000);
      expect(ticksBalanced(reply)).toBe(true);
    }
    expect(m.replies.join("\n").match(/Session-01-2026-11-12-full\.docx/g)).toHaveLength(1);
  });
});

describe("splitForDiscord", () => {
  const para = (n: number) => `Paragraph ${n}: ` + "PC-Alpha walks to Place-Delta. ".repeat(20).trim();

  it("leaves a message that fits alone", () => {
    expect(splitForDiscord("short")).toEqual(["short"]);
  });

  it("cuts at a paragraph break, never mid-line", () => {
    const text = Array.from({ length: 8 }, (_, i) => para(i)).join("\n\n");
    const chunks = splitForDiscord(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(2000);
      expect(c.startsWith("Paragraph ")).toBe(true);
      expect(c.endsWith(".")).toBe(true);
    }
    expect(chunks.join("\n\n")).toBe(text);
  });

  it("cuts between list items", () => {
    const text = Array.from({ length: 40 }, (_, i) => `* item ${i}: ` + "x ".repeat(40).trim()).join("\n");
    for (const c of splitForDiscord(text)) expect(c.startsWith("* item ")).toBe(true);
  });

  it("closes a code block at the cut and reopens it in the next message", () => {
    const text = "Here:\n```\n" + Array.from({ length: 120 }, (_, i) => `line ${i} of the stat block`).join("\n") + "\n```\nDone.";
    const chunks = splitForDiscord(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(2000);
      expect((c.match(/```/g) ?? []).length % 2).toBe(0);
    }
    expect(chunks[1].startsWith("```\n")).toBe(true);
  });

  it("does not cut inside an inline-code span on one long line", () => {
    const text = "word ".repeat(380) + "`a b c d e f g h i j k l m n o p q r s t`" + " word".repeat(200);
    for (const c of splitForDiscord(text)) expect(ticksBalanced(c)).toBe(true);
  });

  it("reopens a code block with its language", () => {
    const text = "```md\n" + Array.from({ length: 150 }, (_, i) => `line ${i} of the handout`).join("\n") + "\n```";
    const chunks = splitForDiscord(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks.slice(1)) expect(c.startsWith("```md\n")).toBe(true);
  });

  it("keeps a closed-off code block inside the limit even when a line has no break", () => {
    const text = "```\n" + "x".repeat(4000) + "\n```";
    for (const c of splitForDiscord(text)) {
      expect(c.length).toBeLessThanOrEqual(2000);
      expect((c.match(/```/g) ?? []).length % 2).toBe(0);
    }
  });

  it("never splits a run of backticks on a hard cut", () => {
    const chunks = splitForDiscord("y".repeat(1994) + "```" + "z".repeat(500));
    expect(chunks[0].endsWith("y")).toBe(true);
    expect(chunks[1].startsWith("```")).toBe(true);
  });

  it("does not cut inside an inline-code span that crosses the limit", () => {
    const text = "word ".repeat(390) + "`" + "a ".repeat(40) + "`" + " word".repeat(100);
    const chunks = splitForDiscord(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(ticksBalanced(c)).toBe(true);
  });

  it("refuses a limit too small to hold a fence", () => {
    expect(() => splitForDiscord("abc", 4)).toThrow(RangeError);
  });

  it("cuts a single unbroken run hard rather than looping", () => {
    const chunks = splitForDiscord("x".repeat(4500));
    expect(chunks.every(c => c.length <= 2000)).toBe(true);
    expect(chunks.join("")).toBe("x".repeat(4500));
  });
});
