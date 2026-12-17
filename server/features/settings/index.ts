// settings: the feature's entry point. Other features and the composition root
// import from here, never from a file inside this folder
// (docs/dev/tests/boundaries.test.ts, decision 0007). It re-exports only
// what they use.

export { createSettingsRouter } from "./routes/settings";
export { getSettings, saveSettings } from "./services/settings";
export type { GuardrailFlags, LlmProvider, Settings, SurfaceConfig } from "./services/settings";
