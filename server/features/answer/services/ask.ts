// Answering a question, with no knowledge of where it came from.
//
// Everything here used to live inside discord/handler.ts, interleaved with
// mention-stripping, typing indicators and 2000-character chunking. Only that
// last group is actually about Discord; the rest — the pause check, persona
// resolution, prompt assembly, generation, lore-gap recording, citation
// stripping — is the product.
//
// Surfaces own presentation and nothing else. They decide how to render an
// error, how long a message may be, and whether to whisper; they do not decide
// what the bot knows or how it answers, because two surfaces that disagree
// about that are two different bots.

import { getSettings } from "../../settings/index";
import { admitQuestion } from "./gate";
import { retrieveLore, retrievalOpts } from "./retrieve";
import { chooseVoice, composeParts, composeSystemPrompt } from "./compose";
import { generateAnswer } from "./generate";
import { finishAnswer } from "./finish";
import type { AskResult, Question } from "./types";

/**
 * Answer one question: gate, retrieve, compose, generate, finish, in that
 * order (docs/dev/BEHAVIOUR.md). Each stage is its own module; this function
 * is only the order they run in.
 *
 * Throws on adapter failure — the surface decides how to show that, because
 * "post an error into a shared game chat" and "reply in a Discord thread" are
 * genuinely different calls. Swallowing it here would leave every surface
 * unable to distinguish a broken key from a quiet bot.
 */
export async function ask(question: Question): Promise<AskResult> {
  const skipped = admitQuestion(question);
  if (skipped) return skipped;

  const settings = getSettings();
  const voice = chooseVoice(settings);

  // Attachments go THROUGH the composer, not after it. Pushing them onto the
  // finished array put a player's uploaded file after the closing fence and
  // after the INSTRUCTIONS block — the most persuasive position in the prompt,
  // and the only asker-controlled text that reached the model unsanitised.
  const opts = { ...retrievalOpts(settings), personaActive: voice.personaActive, askerParts: question.parts };
  const lore = await retrieveLore(question.text, opts);
  const parts = composeParts(question.text, lore, opts);
  const systemPrompt = composeSystemPrompt(voice, settings);

  const { result, adapterName } = await generateAnswer(question, settings, systemPrompt, parts);
  return finishAnswer(question, settings, parts, result, adapterName);
}
