// Retrieve stage: the lore a question sees. The knowledge bundle from the
// folder or the Obsidian vault, and the GM clarifications that match the
// question by meaning. Nothing here shapes the prompt; compose.ts does that.

import { getKnowledgeBundle, type KnowledgeBundle } from "../../lore/index";
import { getRelevantClarifications, type ClarificationMatch } from "../../campaign-memory/index";
import type { Settings } from "../../settings/index";

export interface RetrievalOpts {
  topK?: number;
  threshold?: number;
}

export interface RetrievedLore {
  knowledge: KnowledgeBundle;
  matches: ClarificationMatch[];
}

// Only clarifications that semantically match the query are injected. The
// model still sees the full knowledge base; clarifications are pre-filtered so
// even a hundreds-of-rows clarification table doesn't blow the context budget.
export async function retrieveLore(userPrompt: string, opts: RetrievalOpts = {}): Promise<RetrievedLore> {
  console.log("DEBUG: Compiling Knowledge Base...");
  const knowledge = await getKnowledgeBundle(userPrompt);
  console.log(
    `DEBUG: KB mode=${knowledge.meta.mode} notes=${knowledge.meta.notesIncluded}/${knowledge.meta.notesTotal}` +
      (knowledge.meta.fellBackBecause ? ` (fell back: ${knowledge.meta.fellBackBecause})` : "")
  );
  const matches = await getRelevantClarifications(userPrompt, opts);
  console.log(`DEBUG: Retrieved ${matches.length} relevant clarification(s).`);
  for (const m of matches) {
    console.log(`DEBUG:   - [clarification: ${m.clarification.id}] score=${m.score.toFixed(3)}`);
  }
  return { knowledge, matches };
}

export function retrievalOpts(settings: Settings): RetrievalOpts {
  return {
    topK: settings.clarificationTopK,
    threshold: settings.clarificationThreshold,
  };
}
