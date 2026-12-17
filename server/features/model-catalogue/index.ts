// model-catalogue: the feature's entry point. Other features and the composition root
// import from here, never from a file inside this folder
// (docs/dev/tests/boundaries.test.ts, decision 0007). It re-exports only
// what they use.

export { modelsRouter } from "./routes/models";
export { openrouterRouter } from "./routes/openrouter";
