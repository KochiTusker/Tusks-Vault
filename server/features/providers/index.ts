// providers: the feature's entry point. Other features and the composition root
// import from here, never from a file inside this folder
// (docs/dev/tests/boundaries.test.ts, decision 0007). It re-exports only
// what they use.

export { claudeCodeRouter } from "./routes/claude-code";
export { keysRouter } from "./routes/keys";
export { modelProbeRouter } from "./routes/model-probe";
export { providersRouter } from "./routes/providers";
export { requiresPaidGeminiKey } from "./services/gemini-text-models";
export { keysPathForDiagnostics, listKeys, resolveKeyRecordForProvider } from "./services/keys/store";
export { readAvailability, verificationOf } from "./services/model-probe";
export type { ProbeSlot } from "./services/model-probe";
export { getCatalogue, isTextModel } from "./services/openrouter-catalogue";
export type { OpenRouterCatalogue, OpenRouterModel } from "./services/openrouter-catalogue";
export { chatSafeError, formatAdapterError, getAdapter, resolveProvider } from "./services/registry";
export type { ContentPart, GenerateResult } from "./services/types";
