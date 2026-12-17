// maintenance: the feature's entry point. Other features and the composition root
// import from here, never from a file inside this folder
// (docs/dev/tests/boundaries.test.ts, decision 0007). It re-exports only
// what they use.

export { devCredentialRouter } from "./routes/dev-credential";
export { diagnosticsRouter } from "./routes/diagnostics";
export { logsRouter } from "./routes/logs";
export { updatesRouter } from "./routes/updates";
export { buildDiagnosticBundle } from "./services/diagnose/bundle";
export { installLogCapture } from "./services/log-capture";
export { warnIfNodeModulesStale } from "./services/updater";
