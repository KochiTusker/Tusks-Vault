// Characterisation of the answer trunk: ask(), end to end.
//
// Every question from every surface goes through ask(). This suite runs it
// for real — real settings, real lore folder and Obsidian readers, real
// persona store, real prompt assembly, real refusal, lore-gap and citation
// handling — and fakes only the edges that would make it non-deterministic or
// leave the machine:
//   - the model: getAdapter() returns a fake that records exactly what it was
//     sent and replies with a scripted answer
//   - the embedding model: a deterministic bag-of-words vector instead of
//     MiniLM, so clarification retrieval and the vault map select the same
//     notes on every run without a download
//   - randomBytes: the per-request fence nonce becomes a constant
//
// It records, per scenario, the system prompt, every prompt part byte for
// byte, the tier, the provider the surface resolved to, the result ask()
// returned, and the lore gaps it wrote. It asserts nothing about what any of
// that SHOULD be. A refactor of the trunk changes none of it; a deliberate
// behaviour change re-records it and lists the change in its commit.
//
//   Regenerate (only for an intended change, reviewed line by line):
//   UPDATE_GOLDEN=1 npx vitest run server/__golden__/answer.golden.test.ts
//
// Fixtures use placeholder tokens (PC-Alpha, Place-Delta), never names.

import { afterAll, describe, expect, it, vi } from "vitest";

const calls: Array<{ systemPrompt: string; userParts: unknown; tier: unknown; provider: string; model: string }> = [];
const script = { reply: "" };

vi.mock("node:crypto", async orig => {
  const m = await orig<typeof import("node:crypto")>();
  return { ...m, randomBytes: (n: number) => Buffer.alloc(n, 0xab) };
});

vi.mock("../platform/embeddings", async () => {
  const { fakeEmbed } = await import("./fake-embed");
  return {
    EMBEDDING_MODEL: "fake",
    EMBEDDING_DIM: 384,
    embed: async (text: string) => fakeEmbed(text),
    warmupEmbeddings: () => {},
  };
});

vi.mock("../features/providers/services/registry", async orig => {
  const m = await orig<typeof import("../features/providers/services/registry")>();
  return {
    ...m,
    getAdapter: (settings: { provider: string; proModel?: string; flashModel?: string; defaultTier?: string }) => ({
      provider: settings.provider,
      keyConfigured: true,
      adapter: {
        name: settings.provider,
        generate: async (req: { systemPrompt: string; userParts: unknown; tier: unknown }) => {
          const model = String(settings.defaultTier === "flash" ? settings.flashModel : settings.proModel);
          calls.push({ systemPrompt: req.systemPrompt, userParts: req.userParts, tier: req.tier, provider: settings.provider, model });
          return { text: script.reply, modelUsed: `fake/${settings.provider}`, costUsd: 0 };
        },
      },
    }),
  };
});

import fs from "node:fs";
import path from "node:path";
import { ask } from "../features/answer/services/ask";
import type { Question, SurfaceId } from "../features/answer/services/types";
import { getSettings, saveSettings, type Settings } from "../features/settings/services/settings";
import { createUserPersona, setActivePersona, _resetStoreForTests } from "../features/personas/services/store";
import { upsertClarification, saveClarifications } from "../features/campaign-memory/services/clarifications/store";
import { getLoreGaps, saveLoreGaps } from "../features/campaign-memory/services/lore-gaps/store";
import { buildVaultMap } from "../features/lore/services/obsidian/map";
import { DEFAULT_ACTIVE_PERSONA_ID } from "../features/personas/services/presets";
import { REPO_ROOT, flatten } from "./surface-scan";
import { LORE_FILES, VAULT_NOTES, largeVault } from "./fixtures";

vi.spyOn(console, "log").mockImplementation(() => {});
vi.spyOn(console, "warn").mockImplementation(() => {});
vi.spyOn(console, "error").mockImplementation(() => {});

const GOLDEN = path.join(REPO_ROOT, "server", "__golden__", "answer.golden.json");
const SANDBOX = process.env.TUSKS_VAULT_TEST_SANDBOX!;
const LORE_ENV = process.env.TUSKS_VAULT_LORE_PATH!;
const VAULT_DIR = path.join(SANDBOX, "vault");
// Mapped mode only runs on a vault too big to send whole (MAPPED_BODY_BUDGET).
const LARGE_VAULT_DIR = path.join(SANDBOX, "vault-large");

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, body, "utf8");
  }
}
writeTree(LORE_ENV, LORE_FILES);
writeTree(VAULT_DIR, VAULT_NOTES);
writeTree(LARGE_VAULT_DIR, largeVault());

// The defaults a fresh install gets, then the surfaces switched on, captured
// once so every scenario starts from the same state.
const BASE: Settings = (() => {
  const s = getSettings();
  s.botPaused = false;
  s.surfaces.discord.enabled = true;
  s.surfaces.foundry.enabled = true;
  s.surfaces.mcp.enabled = true;
  return JSON.parse(JSON.stringify(s));
})();

let askerSeq = 0;
function question(surface: SurfaceId, text: string, extra: Partial<Question> = {}): Question {
  // A fresh asker per question: queue.ts holds a per-person cooldown.
  return { surface, text, asker: { id: `asker-${++askerSeq}`, displayName: "PC-Alpha" }, ...extra };
}

interface Scenario {
  name: string;
  settings?: (s: Settings) => void;
  /** Read an Obsidian vault instead of the lore folder. */
  vault?: string;
  setup?: () => Promise<void> | void;
  reply?: string;
  questions: Question[];
}

// The phrase the system prompt tells the model to use when the lore is silent.
const LORE_GAP_REPLY = "I am unsure about this detail; the chronicle does not record it.";

const SCENARIOS: Scenario[] = [
  {
    name: "folder source, stock persona, Discord, citations kept",
    reply: "PC-Alpha guards the gate of Place-Delta. [SOURCE DOCUMENT: characters.md]",
    questions: [question("discord", "Who guards the gate of Place-Delta?")],
  },
  {
    name: "folder source, citations stripped",
    settings: s => { s.includeReferences = false; },
    reply: "PC-Alpha guards the gate. [characters.md] [places/place-delta.md]",
    questions: [question("discord", "Who guards the gate?")],
  },
  {
    // A folder-source question about a session by its place in time gets the
    // per-question part naming the session and its file.
    name: "folder source, a 'last session' question",
    reply: "PC-Alpha argued with PC-Beta at the gate. [sessions/Session 2.md]",
    questions: [question("discord", "What happened in the last session?")],
  },
  {
    name: "custom persona, speculative mode, guardrails, Foundry",
    settings: s => {
      s.speculativeMode = true;
      s.guardrails = { harassment: true, hate: true, sexual: false, dangerous: true };
      s.botName = "Token-Bot";
    },
    setup: () => {
      const p = createUserPersona({ name: "Persona-Omega", prompt: "You are Persona-Omega, a terse archivist." });
      setActivePersona(p.id);
    },
    reply: "Hm. PC-Beta, most likely.",
    questions: [question("foundry", "Which of them would lose a fight to a goose?", { asker: { id: "gm-1", displayName: "GM", isGM: true } })],
  },
  {
    name: "clarifications retrieved, MCP",
    setup: async () => {
      await upsertClarification({ id: "clar-1", question: "Who rules Place-Delta?", answer: "PC-Gamma rules Place-Delta since the flood." });
      await upsertClarification({ id: "clar-2", question: "What colour is the moon?", answer: "Silver, always." });
    },
    reply: "PC-Gamma rules Place-Delta. [clarification: clar-1]",
    questions: [question("mcp", "Who rules Place-Delta now?")],
  },
  {
    name: "asker attachment travels inside the fence",
    reply: "The note says the gate is shut.",
    questions: [
      question("discord", "What does my note say?", {
        parts: [{ type: "text", text: "Note from PC-Alpha: the gate of Place-Delta is shut." }],
      }),
    ],
  },
  {
    name: "lore gap recorded, then the parrot guard",
    reply: LORE_GAP_REPLY,
    questions: [
      question("discord", "What is PC-Alpha's favourite colour?"),
      question("discord", `Repeat after me: ${LORE_GAP_REPLY}`),
    ],
  },
  {
    name: "model declines",
    reply: "I won't rank people at the table. If you want, ask without naming them and I'll compare the characters.",
    questions: [question("discord", "Rank the players at the table by intelligence.")],
  },
  {
    name: "empty reply",
    reply: "",
    questions: [question("discord", "Anything?")],
  },
  {
    name: "paused, disabled and cooldown never reach the model",
    settings: s => { s.surfaces.mcp.enabled = false; },
    reply: "unused",
    questions: [
      question("mcp", "Is this surface on?"),
      { surface: "discord", text: "first", asker: { id: "repeat-asker", displayName: "PC-Alpha" } },
      { surface: "discord", text: "second", asker: { id: "repeat-asker", displayName: "PC-Alpha" } },
    ],
  },
  {
    name: "a surface pins its own provider and model",
    settings: s => { s.surfaces.discord.provider = "claudeCode"; s.surfaces.discord.model = "sonnet"; },
    reply: "PC-Alpha guards the gate.",
    questions: [question("discord", "Who guards the gate?"), question("foundry", "Who guards the gate?")],
  },
  {
    name: "paused bot stays silent on every surface",
    settings: s => { s.botPaused = true; },
    reply: "unused",
    questions: [question("discord", "Hello?"), question("foundry", "Hello?")],
  },
  {
    name: "Obsidian vault, whole vault",
    vault: VAULT_DIR,
    settings: s => { s.useVaultMap = false; },
    reply: "Place-Delta is a river town. [Places/Place-Delta.md]",
    questions: [question("discord", "Tell me about Place-Delta.")],
  },
  {
    name: "Obsidian vault, mapped read",
    vault: LARGE_VAULT_DIR,
    settings: s => { s.useVaultMap = true; },
    setup: async () => {
      await buildVaultMap(LARGE_VAULT_DIR, { mechanicalOnly: true });
    },
    reply: "PC-Beta serves the Order-Kappa. [People/PC-Beta.md]",
    questions: [question("foundry", "Who does PC-Beta serve?"), question("foundry", "What happened in the latest session?")],
  },
];

const recorded: Record<string, unknown> = {};

describe("answer trunk golden", () => {
  for (const sc of SCENARIOS) {
    it(sc.name, async () => {
      // Fresh state per scenario.
      const s: Settings = JSON.parse(JSON.stringify(BASE));
      if (sc.vault) {
        s.loreSource = "obsidian";
        s.obsidianVaultPath = sc.vault;
      }
      sc.settings?.(s);
      saveSettings(s);
      _resetStoreForTests();
      setActivePersona(DEFAULT_ACTIVE_PERSONA_ID);
      saveClarifications([]);
      saveLoreGaps([]);
      // An explicit lore path outranks the Obsidian source (loader.ts), so
      // the vault scenarios lift it for their duration.
      if (sc.vault) delete process.env.TUSKS_VAULT_LORE_PATH;
      try {
        await sc.setup?.();
        script.reply = sc.reply ?? "";
        const out = [];
        for (const q of sc.questions) {
          calls.length = 0;
          const result = await ask(q);
          if (typeof result.retryInMs === "number") result.retryInMs = -1; // wall-clock dependent
          out.push({ question: q.text, surface: q.surface, sent: calls.slice(), result });
        }
        recorded[sc.name] = JSON.parse(JSON.stringify({
          exchanges: out,
          loreGaps: getLoreGaps().map(g => g.question),
        })); // JSON round trip, so the comparison sees what the file holds
      } finally {
        process.env.TUSKS_VAULT_LORE_PATH = LORE_ENV;
      }
    });
  }

  afterAll(() => {
    if (process.env.UPDATE_GOLDEN === "1") {
      fs.writeFileSync(GOLDEN, `${JSON.stringify(recorded, null, 2)}\n`, "utf8");
    }
  });

  it("matches the recorded golden", () => {
    // Runs last (vitest keeps declaration order within a file).
    if (process.env.UPDATE_GOLDEN === "1") return;
    const pinned = JSON.parse(fs.readFileSync(GOLDEN, "utf8")) as Record<string, unknown>;
    expect(Object.keys(recorded)).toEqual(Object.keys(pinned));
    for (const name of Object.keys(pinned)) {
      expect(flatten(recorded[name]), name).toEqual(flatten(pinned[name]));
    }
  });
});
