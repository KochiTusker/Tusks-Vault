// Generate stage: one call to the model this surface answers on, through the
// provider registry and its retry layer, queued per surface.

import { getAdapter, type ContentPart, type GenerateResult } from "../../providers/index";
import type { Settings } from "../../settings/index";
import { generationStarted, generationFinished } from "./generation-state";
import { resolveSurfaceProvider } from "./surfaces";
import { concurrencyFor, runQueued } from "./queue";
import type { Question } from "./types";

export interface Generated {
  result: GenerateResult;
  /** The adapter that answered, for the finish stage's log line. */
  adapterName: string;
}

export async function generateAnswer(
  question: Question,
  settings: Settings,
  systemPrompt: string,
  parts: ContentPart[]
): Promise<Generated> {
  // A surface may pin its own provider — the chat surfaces can answer on a
  // Claude Code subscription while the dashboard's own work keeps using
  // whatever is globally selected.
  const effective = resolveSurfaceProvider(settings, question.surface);
  const resolved = getAdapter(effective);
  console.log(
    `[ask] surface=${question.surface} provider=${resolved.provider} tier=${effective.defaultTier} ` +
      `prompt="${question.text.substring(0, 100)}..."`
  );

  // Bracket the LLM call with the shared generating signal so the dashboard's
  // answer-reactive chrome tracks real work. `finally`, not a happy-path
  // decrement — a thrown call must not leave the signal stuck on.
  //
  // Queued per surface, so a table asking four questions at once does not start
  // four generations. Only the generation is inside the queue: assembly and
  // retrieval are cheap next to the model call, and holding a slot across them
  // would serialise work that has no reason to be serial.
  const result = await runQueued(question.surface, concurrencyFor(resolved.provider), async () => {
    generationStarted();
    try {
      return await resolved.adapter.generate({
        systemPrompt,
        userParts: parts,
        tier: effective.defaultTier,
      });
    } finally {
      generationFinished();
    }
  });
  return { result, adapterName: resolved.adapter.name };
}
