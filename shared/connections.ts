// The words the dashboard and the server use for an AI connection, its model
// tier and a key's billing tier. Both sides read and write them over the API,
// so they are defined once, here. Types only.

/** Reachable connections. There are no direct Anthropic or OpenAI slots: the
 *  same models are reached through OpenRouter on one key, at one bill.
 *  `claudeCode` bills against the user's Claude subscription via their local
 *  CLI and needs no key at all. */
export type LlmProvider = "gemini" | "openrouter" | "ollama" | "claudeCode";

export type LlmTier = "pro" | "flash";

export type KeyTier = "free" | "paid" | "n/a";

/** Where Claude Code's sign-in stands, as Settings shows it
 *  (GET/POST /api/claude-code/sign-in). The server drives Claude Code's own
 *  `claude auth login`; the login it saves stays with Claude Code. `url` is the
 *  publisher's sign-in page, served only to this computer. */
export type ClaudeCodeSignIn =
  | { state: "idle" }
  /** Launching Claude Code (in Docker, downloading it first). */
  | { state: "starting" }
  /** The link is ready: open it, approve, paste the code back. `message`
   *  carries Claude Code's reply to a code it did not accept. */
  | { state: "waiting"; url: string; message?: string }
  /** A code was sent; Claude Code is finishing the sign-in. */
  | { state: "checking"; url: string }
  | { state: "done" }
  | { state: "failed"; message: string };
