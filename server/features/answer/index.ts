// answer: the feature's entry point. Other features and the composition root
// import from here, never from a file inside this folder
// (docs/dev/tests/boundaries.test.ts, decision 0007). It re-exports only
// what they use.

export { ask } from "./services/ask";
export { answerGate } from "./services/gate";
export { retrievalOpts } from "./services/retrieve";
export { collapseCitations } from "./services/strip-references";
export { isGenerating } from "./services/generation-state";
export { isSurfaceEnabled } from "./services/surfaces";
export type { SurfaceId } from "./services/types";
