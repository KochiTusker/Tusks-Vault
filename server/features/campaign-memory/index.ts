// campaign-memory: the feature's entry point. Other features and the composition root
// import from here, never from a file inside this folder
// (docs/dev/tests/boundaries.test.ts, decision 0007). It re-exports only
// what they use.

export { clarificationsRouter } from "./routes/clarifications";
export { loreGapsRouter } from "./routes/lore-gaps";
export {
  backfillClarificationEmbeddings,
  getRelevantClarifications,
} from "./services/clarifications/retrieve";
export type { ClarificationMatch } from "./services/clarifications/retrieve";
export { getClarifications, hasEmbedding } from "./services/clarifications/store";
export { recordLoreGap, responseContainsLoreGapTrigger } from "./services/lore-gaps/store";
