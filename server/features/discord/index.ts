// discord: the feature's entry point. Other features and the composition root
// import from here, never from a file inside this folder
// (docs/dev/tests/boundaries.test.ts, decision 0007). It re-exports only
// what they use.

export { discordRouter } from "./routes/discord";
export { botState, discordClient, loginDiscord } from "./services/client";
export { registerDiscordHandlers } from "./services/surface";
