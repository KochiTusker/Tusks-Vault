// Finish stage: what the answer means once the model has spoken. A refusal is
// labelled, a real lore gap is recorded, and citation markers are stripped for
// display when the dashboard says so.

import type { ContentPart, GenerateResult } from "../../providers/index";
import { LORE_GAP_TRIGGER_FRAGMENT } from "../../prompt-text/index";
import { recordLoreGap, responseContainsLoreGapTrigger } from "../../campaign-memory/index";
import type { Settings } from "../../settings/index";
import { sourceNamesIn, stripReferenceMarkers } from "./strip-references";
import { detectRefusal } from "./refusal";
import type { AskResult, Question } from "./types";

export function finishAnswer(
  question: Question,
  settings: Settings,
  parts: ContentPart[],
  result: GenerateResult,
  adapterName: string
): AskResult {
  if (!result.text) {
    console.error(`[ask] empty response from ${adapterName} model=${result.modelUsed}`);
    return { answered: false, skipped: "empty", modelUsed: result.modelUsed };
  }

  // A decline is not a lore gap. "I won't rank people that way" says nothing
  // about the chronicle being incomplete, and recording it would put a
  // question in the DM's queue that no clarification could ever resolve.
  // Runs first so the gap path can be skipped outright.
  const refusal = detectRefusal(result.text);
  if (refusal.refused) {
    console.log(`[ask] model declined (${refusal.kind}): ${refusal.matched ?? ""}`);
  }

  // Both detectors read the RAW model output, before stripping. Neither the
  // trigger phrase nor a decline carries a citation marker, so stripping
  // would not change either result — but doing it in this order keeps the
  // contract obvious.
  // An asker who simply QUOTES the trigger phrase gets it echoed back, and the
  // detector is a substring match by design (providers rewrap the sentence), so
  // parroting used to write the asker s own text straight into the GM s Lore
  // Gaps queue. Verified before this guard: asking the bot to repeat the phrase
  // verbatim did exactly that. A gap the asker dictated is not a gap, so a
  // question already carrying the phrase cannot record one.
  // Everything the ASKER supplied, not just what they typed. An attachment is
  // the same untrusted person with a bigger payload, and discord.ts accepts a
  // message with no text at all when a file is attached — so reading only
  // question.text left the guard structurally unable to fire on the channel
  // that carries the whole payload.
  const askerSupplied = [
    question.text,
    ...(question.parts ?? []).filter(p => p.type === "text").map(p => p.text),
  ]
    .join(" ")
    .toLowerCase();
  const askerParroted = askerSupplied.includes(LORE_GAP_TRIGGER_FRAGMENT);
  const loreGapRecorded =
    !refusal.refused && !askerParroted && responseContainsLoreGapTrigger(result.text);
  if (loreGapRecorded) recordLoreGap(question.text);

  // Display text is then optionally stripped per the dashboard toggle — the
  // model still emitted citations and used them to ground the answer; the
  // reader just sees clean prose.
  //
  // The source list comes from the prompt that was actually sent, so the strip
  // matches what the model was looking at when it cited. Without it, a citation
  // the model shortened — `[Maera the Ashbound]` for a note the header called
  // `02 - NPCs/Background/Maera the Ashbound.md` — survived the strip, and the
  // toggle looked broken to anyone reading an Obsidian vault.
  const text = settings.includeReferences
    ? result.text
    : stripReferenceMarkers(result.text, sourceNamesIn(parts));

  return {
    answered: true,
    text,
    modelUsed: result.modelUsed,
    costUsd: result.costUsd,
    loreGapRecorded,
    // Surfaces present the text either way — the model's own decline is the
    // best explanation available, and hiding it would leave the asker staring
    // at a non-answer. What this carries is the LABEL, so a decline is not
    // mistaken for chronicle content and so a surface can add its own framing.
    declined: refusal.refused,
    declineKind: refusal.kind,
  };
}
