// Discord, reduced to plumbing.
//
// This file used to be discord/handler.ts and contained the whole product:
// prompt assembly, persona resolution, the adapter call, lore-gap recording,
// citation stripping. All of that now lives in the answer feature (ask() in
// server/features/answer/services/ask.ts), where the other surfaces can reach it.
//
// What is left is genuinely Discord-shaped and belongs nowhere else: knowing
// that a mention or a DM is an invitation to answer, that `<@id>` has to come
// out of the text, that a typing indicator exists, and that 2000 characters is
// a hard ceiling.

import { Message } from "discord.js";
import { parseDiscordAttachments } from "./attachments";
import { chatSafeError } from "../../providers/index";
import { answerGate, ask, collapseCitations } from "../../answer/index";
import { discordClient } from "./client";

const DISCORD_MAX_LEN = 2000;

export interface DiscordHandlerDeps {
  /** Writes a diagnostic bundle after a failed reply. Passed in by the server's
   *  boot (it is the diagnostics feature's buildDiagnosticBundle): diagnostics
   *  reads the Discord connection's state, so an import back from here would
   *  make the two depend on each other. */
  reportFailure: (trigger: string) => Promise<unknown>;
}

export function registerDiscordHandlers(deps: DiscordHandlerDeps): void {
  discordClient.on("messageCreate", (message: Message) => handleMessage(message, deps));
}

async function handleMessage(message: Message, { reportFailure }: DiscordHandlerDeps): Promise<void> {
  if (message.author.bot) return;

  const isMentioned = message.mentions.has(discordClient.user!);
  const isDM = !message.guild;
  if (!isMentioned && !isDM) return;

  try {
    // FIRST, before any side effect. A paused or switched-off bot is
    // completely silent: no "Tusk is typing…" flicker, no reply to a bare
    // mention, no attachment parsing, no token spend. The bot stays logged
    // into Discord so unpausing from the dashboard is instant, and Discord's
    // presence indicator still shows it online.
    const gate = answerGate("discord");
    if (!gate.allowed) {
      console.log(`[discord] ${gate.reason} — ignoring mention from ${message.author.tag}`);
      return;
    }

    const userPrompt = stripMention(message.content, discordClient.user?.id);

    if (!userPrompt && message.attachments.size === 0) {
      await message.reply("How can I help you today?");
      return;
    }

    const parts =
      message.attachments.size > 0
        ? await parseDiscordAttachments(message.attachments.values())
        : undefined;

    const typing = startTyping(message);
    let result;
    try {
      result = await ask({
        text: userPrompt,
        parts,
        asker: { id: message.author.id, displayName: message.author.tag },
        surface: "discord",
      });
    } finally {
      typing.stop();
    }

    if (!result.answered) {
      // `paused` and `disabled` are deliberate silence — the user switched
      // the bot off and a reply would contradict that. `empty` is a failure
      // the user needs told about, because silence there is indistinguishable
      // from the bot ignoring them.
      if (result.skipped === "empty") {
        await message.reply(
          "I'm sorry, I couldn't generate a response. The content might have been blocked or the model failed to respond."
        );
      }
      return;
    }

    await replyChunked(message, result.text!);
  } catch (error) {
    console.error("Error processing message:", error);
    // A failed reply is exactly when the state snapshot matters — write a
    // diagnostic bundle in the background. Best-effort: bundling must never
    // compound the failure it documents.
    // Promise.resolve().then: a reporter that throws synchronously must not
    // skip the reply below either.
    const trigger = `discord reply error: ${(error as Error)?.message ?? String(error)}`;
    void Promise.resolve()
      .then(() => reportFailure(trigger))
      .catch(() => {});
    // Verbose to Vault's own console (above) and to the diagnostic bundle;
    // generic to the channel. The operator message names the provider, the
    // model and the env var to set — a channel is the wrong audience for all
    // three, and the GM reads the console, not the chat log.
    await message.reply(chatSafeError(error));
  }
}

/** Discord's typing indicator lapses after ~10s, and an answer can take
 *  longer than that — a single sendTyping leaves the user watching nothing
 *  for the rest of the wait. Refresh it until the answer lands. */
function startTyping(message: Message): { stop: () => void } {
  const send = () => {
    if (message.channel && "sendTyping" in message.channel) {
      void (message.channel as { sendTyping: () => Promise<void> }).sendTyping().catch(() => {});
    }
  };
  send();
  const timer = setInterval(send, 8_000);
  return { stop: () => clearInterval(timer) };
}

function stripMention(content: string, botId: string | undefined): string {
  if (!botId) return content.trim();
  return content.replace(`<@!${botId}>`, "").replace(`<@${botId}>`, "").trim();
}

async function replyChunked(message: Message, text: string): Promise<void> {
  const chunks = splitForDiscord(formatForDiscord(text));
  if (chunks.length === 0) {
    await message.reply("I'm sorry, I couldn't generate a response.");
    return;
  }
  for (const chunk of chunks) {
    await message.reply(chunk);
  }
}

/**
 * The answer as a Discord message: citations gathered into one small
 * "Sources" line at the end instead of repeated after every bullet.
 *
 * `-#` is Discord's subtext, so the line reads as a footnote. A reply with
 * references hidden carries no citations and comes back as it was.
 */
export function formatForDiscord(text: string): string {
  const { text: body, sources } = collapseCitations(text);
  if (sources.length === 0) return text;
  return `${body.trimEnd()}\n\n-# Sources: ${sources.map(s => `\`${s}\``).join(", ")}`;
}

const FENCE = "```";

/**
 * Split a reply into messages Discord accepts, without breaking its markdown.
 *
 * Cutting at exactly 2000 characters split a citation, a bullet and an
 * inline-code span down the middle, and the second message opened with a
 * stray backtick that turned the rest of it into one grey code block. So the
 * cut moves back to the nearest paragraph break, then line break, then space,
 * never into an inline-code span, and a code block that spans the cut is
 * closed at the end of one message and reopened at the start of the next.
 */
export function splitForDiscord(text: string, max: number = DISCORD_MAX_LEN): string[] {
  if (max < 64) throw new RangeError(`splitForDiscord needs room for a code fence: max ${max}`);
  const chunks: string[] = [];
  let rest = text;
  // The fence line that opened a code block still open at the last cut
  // ("```md"), reopened as written so the block keeps its language.
  let opener: string | null = null;
  while (rest.length > 0) {
    const prefix = opener ? `${opener}\n` : "";
    if (prefix.length + rest.length <= max) {
      chunks.push(prefix + rest);
      break;
    }
    // Room for the fence this chunk may need to close ("\n```").
    const limit = max - prefix.length - FENCE.length - 1;
    let cut = bestCut(rest, limit);
    let chunk = rest.slice(0, cut).trimEnd();
    if (!chunk.trim()) {
      // Nothing but whitespace before the cut: take the hard cut instead.
      cut = hardCut(rest, limit);
      chunk = rest.slice(0, cut);
    }
    opener = openFenceAfter(chunk, opener);
    chunks.push(prefix + chunk + (opener ? `\n${FENCE}` : ""));
    // The break itself is dropped; inside a code block, indentation is code.
    rest = rest.slice(cut);
    rest = opener ? rest.replace(/^\r?\n/, "") : rest.replace(/^\s+/, "");
  }
  return chunks.filter(c => c.trim().length > 0);
}

/** The fence line of a code block left open at the end of `chunk`, given the
 *  one open at its start; null when none is open. */
function openFenceAfter(chunk: string, openAtStart: string | null): string | null {
  let open = openAtStart;
  for (const line of chunk.split("\n")) {
    // A fence line holds no further backticks; "```x``` y" is inline code.
    const m = line.match(/^\s*(```[^`\s]*)[^`]*$/);
    if (!m) continue;
    // A language tag long enough to crowd the message is reopened bare.
    open = open ? null : m[1].length <= 24 ? m[1] : FENCE;
  }
  return open;
}

/** A cut at `limit`, moved back off a run of backticks so a fence or a code
 *  span's delimiter is never split between two messages. */
function hardCut(text: string, limit: number): number {
  let cut = limit;
  while (cut > 1 && text[cut - 1] === "`") cut--;
  return cut > 1 ? cut : limit;
}

/** Where to cut `text` at or before `limit`: the last paragraph break, else
 *  the last line break, else the last space outside inline code, in the back
 *  half of the window. A window with none of those is cut hard. */
function bestCut(text: string, limit: number): number {
  const window = text.slice(0, limit + 1);
  const floor = Math.floor(limit / 2);
  const para = window.lastIndexOf("\n\n");
  if (para >= floor) return para;
  const line = window.lastIndexOf("\n");
  if (line >= floor) return line;
  for (let i = Math.min(limit, window.length - 1); i >= floor; i--) {
    if (window[i] !== " ") continue;
    // An odd number of backticks since the line began means the space sits
    // inside an inline-code span; cutting there leaves a dangling backtick.
    const lineStart = window.lastIndexOf("\n", i) + 1;
    const ticks = (window.slice(lineStart, i).match(/`/g) ?? []).length;
    if (ticks % 2 === 0) return i;
  }
  return hardCut(text, limit);
}
