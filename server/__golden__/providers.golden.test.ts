// Characterisation of what each provider adapter actually sends.
//
// The answer golden stops at the adapter boundary. This suite starts there:
// the same prompt goes into each of the four adapters and the request each
// one puts on the wire is recorded — the Gemini SDK call, the OpenRouter
// body (routing policy included), the Ollama HTTP body, and the Claude Code
// child process (command, arguments, which credential variables survive the
// environment strip, and stdin). Nothing leaves the machine: the SDKs,
// `fetch` and `spawn` are all replaced.
//
// It also pins how settings resolve to a provider and model, because that
// decides which of these requests a question produces.
//
//   Regenerate (only for an intended change, reviewed line by line):
//   UPDATE_GOLDEN=1 npx vitest run server/__golden__/providers.golden.test.ts

import { EventEmitter } from "node:events";
import { afterAll, describe, expect, it, vi } from "vitest";

const sent: unknown[] = [];

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    constructor(opts: { apiKey: string }) {
      sent.push({ geminiClient: { apiKeyLength: opts.apiKey.length } });
    }
    models = {
      generateContent: async (args: unknown) => {
        sent.push({ generateContent: args });
        return { text: "gemini reply" };
      },
    };
  },
}));

vi.mock("openai", () => ({
  default: class {
    constructor(opts: { apiKey: string; baseURL: string }) {
      sent.push({ openaiClient: { baseURL: opts.baseURL, apiKeyLength: opts.apiKey.length } });
    }
    chat = {
      completions: {
        create: async (body: unknown) => {
          sent.push({ chatCompletionsCreate: body });
          return { choices: [{ message: { content: "openrouter reply" }, finish_reason: "stop" }], usage: { cost: 0.0012 } };
        },
      },
    };
  },
}));

vi.mock("node:child_process", async orig => {
  const m = await orig<typeof import("node:child_process")>();
  const spawn = (command: string, args: string[], opts: { shell?: boolean; env: NodeJS.ProcessEnv; cwd: string }) => {
    const child = new EventEmitter() as EventEmitter & Record<string, unknown>;
    let stdin = "";
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = Object.assign(new EventEmitter(), {
      write: (chunk: string) => { stdin += chunk; return true; },
      end: (chunk?: string) => {
        if (chunk) stdin += chunk;
        sent.push({
          spawn: {
            command,
            args,
            shell: opts.shell ?? false,
            // Names only, and only the ones the strip is about.
            credentialEnvSurvives: Object.keys(opts.env).filter(k => /^ANTHROPIC_/i.test(k)).sort(),
            cwdIsSandbox: /tusks-vault-claude-/.test(opts.cwd),
            stdin,
          },
        });
        setImmediate(() => {
          (child.stdout as EventEmitter).emit("data", Buffer.from(JSON.stringify({ result: "claude reply", total_cost_usd: 0 })));
          child.emit("close", 0, null);
        });
      },
    });
    child.kill = () => true;
    child.pid = 4242;
    return child;
  };
  return { ...m, spawn, default: { ...m, spawn } };
});

import fs from "node:fs";
import path from "node:path";
import { createGeminiAdapter } from "../features/providers/services/gemini";
import { createOpenRouterAdapter } from "../features/providers/services/openrouter";
import { createOllamaAdapter } from "../features/providers/services/ollama";
import { createClaudeCodeAdapter } from "../features/providers/services/claude-code";
import { getAdapter } from "../features/providers/services/registry";
import { getSettings, type Settings } from "../features/settings/services/settings";
import type { GenerateInput } from "../features/providers/services/types";
import { makePdf } from "./fixtures";
import { REPO_ROOT, flatten } from "./surface-scan";

vi.spyOn(console, "log").mockImplementation(() => {});
vi.spyOn(console, "warn").mockImplementation(() => {});

const GOLDEN = path.join(REPO_ROOT, "server", "__golden__", "providers.golden.json");

// fetch: Ollama's chat endpoint answers; everything else (the OpenRouter
// catalogue) is refused, which is the no-network case the adapters handle.
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  if (u.endsWith("/api/chat")) {
    sent.push({ fetch: { url: u, method: init?.method, redirect: init?.redirect, headers: init?.headers, body: JSON.parse(String(init?.body)) } });
    return new Response(JSON.stringify({ message: { content: "ollama reply" } }), { status: 200 });
  }
  sent.push({ fetchRefused: u });
  throw new Error("network disabled in golden");
}) as typeof fetch;

// Credential variables a stray shell may carry; the Claude Code strip must
// remove every one of them, whatever their case.
process.env.ANTHROPIC_API_KEY = "placeholder";
process.env.anthropic_auth_token = "placeholder";

const INPUT: GenerateInput = {
  systemPrompt: "SYSTEM: answer from the lore only.",
  userParts: [
    { type: "text", text: "### GLOBAL KNOWLEDGE BASE\n\n[SOURCE DOCUMENT: characters.md]\nPC-Alpha guards the gate.", cacheable: true },
    { type: "text", text: "\n\nQUESTION: Who guards the gate?" },
    { type: "image", mime: "image/png", base64: "iVBORw0KGgo=" },
  ],
  tier: "flash",
};

const recorded: Record<string, unknown> = {};

async function capture(name: string, run: () => Promise<unknown>): Promise<void> {
  sent.length = 0;
  let result: unknown;
  try {
    result = await run();
  } catch (err) {
    result = { error: (err as Error).message };
  }
  recorded[name] = JSON.parse(JSON.stringify({ sent: sent.slice(), result }));
}

describe("provider request golden", () => {
  it("Gemini", async () => {
    const a = createGeminiAdapter({
      apiKey: "AIza-placeholder",
      proModel: "gemini-pro-x",
      flashModel: "gemini-flash-x",
      guardrails: { harassment: true, hate: false, sexual: true, dangerous: false },
    });
    await capture("gemini flash", () => a.generate(INPUT));
    await capture("gemini pro, output cap", () => a.generate({ ...INPUT, tier: "pro", maxOutputTokens: 1000 }));
  });

  it("OpenRouter", async () => {
    const a = createOpenRouterAdapter({ apiKey: "sk-or-placeholder", proModel: "vendor/pro-x", flashModel: "vendor/flash-x", dataSharingOptIn: [] });
    await capture("openrouter flash", () => a.generate(INPUT));
    const opted = createOpenRouterAdapter({ apiKey: "sk-or-placeholder", proModel: "vendor/pro-x", flashModel: "vendor/flash-x", dataSharingOptIn: ["vendor/pro-x"] });
    await capture("openrouter pro, data-sharing opt-in", () => opted.generate({ ...INPUT, tier: "pro" }));
  });

  it("Ollama", async () => {
    const a = createOllamaAdapter({ proModel: "local-pro", flashModel: "local-flash", baseUrl: "http://127.0.0.1:11434" });
    await capture("ollama flash", () => a.generate(INPUT));
  });

  it("Claude Code, on each platform's spawn path", async () => {
    // The spawn differs by platform (Windows needs a shell for the .cmd
    // shim), so both are pinned, and the result is the same on any machine.
    const a = createClaudeCodeAdapter({ proModel: "opus", flashModel: "sonnet" });
    const real = Object.getOwnPropertyDescriptor(process, "platform")!;
    try {
      for (const platform of ["linux", "win32"] as const) {
        Object.defineProperty(process, "platform", { value: platform });
        await capture(`claude code flash (${platform})`, () => a.generate(INPUT));
      }
    } finally {
      Object.defineProperty(process, "platform", real);
    }
  });

  it("a PDF document part, on every provider", async () => {
    // Gemini passes the file on; OpenRouter, Ollama and Claude Code extract
    // its text. Both paths are pinned because the answer golden sends text
    // only, and so is the extraction failure each text path reports.
    const pdf: GenerateInput = {
      ...INPUT,
      userParts: [
        ...INPUT.userParts.slice(0, 2),
        { type: "document", mime: "application/pdf", base64: makePdf("PC-Beta drew the map").toString("base64"), name: "map.pdf" },
      ],
    };
    const gem = createGeminiAdapter({ apiKey: "AIza-placeholder", proModel: "gemini-pro-x", flashModel: "gemini-flash-x" });
    await capture("gemini, PDF part", () => gem.generate(pdf));
    const or = createOpenRouterAdapter({ apiKey: "sk-or-placeholder", proModel: "vendor/pro-x", flashModel: "vendor/flash-x", dataSharingOptIn: [] });
    await capture("openrouter, PDF part", () => or.generate(pdf));
    const ol = createOllamaAdapter({ proModel: "local-pro", flashModel: "local-flash", baseUrl: "http://127.0.0.1:11434" });
    await capture("ollama, PDF part", () => ol.generate(pdf));
    const broken: GenerateInput = {
      ...INPUT,
      userParts: [
        ...INPUT.userParts.slice(0, 2),
        { type: "document", mime: "application/pdf", base64: Buffer.from("%PDF-1.4 not a real pdf").toString("base64"), name: "broken.pdf" },
      ],
    };
    // Which adapter logs an unreadable PDF, and under which tag, is part of
    // the behaviour: the server log is how a user finds out why.
    const pdfLog = () =>
      errors.mock.calls.filter(c => String(c[0]).includes("failed to extract PDF text")).map(c => String(c[0]));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await capture("openrouter, unreadable PDF", () => or.generate(broken));
      expect(pdfLog()).toEqual(["[openrouter] failed to extract PDF text from broken.pdf:"]);
      errors.mockClear();
      await capture("ollama, unreadable PDF", () => ol.generate(broken));
      expect(pdfLog()).toEqual(["[ollama] failed to extract PDF text from broken.pdf:"]);
      errors.mockClear();
    } finally {
      errors.mockRestore();
    }
    const cc = createClaudeCodeAdapter({ proModel: "opus", flashModel: "sonnet" });
    const real = Object.getOwnPropertyDescriptor(process, "platform")!;
    try {
      Object.defineProperty(process, "platform", { value: "linux" });
      await capture("claude code, PDF part", () => cc.generate(pdf));
      const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await capture("claude code, unreadable PDF", () => cc.generate(broken));
        expect(quiet.mock.calls.filter(c => String(c[0]).includes("failed to extract PDF text"))).toEqual([]);
      } finally {
        quiet.mockRestore();
      }
    } finally {
      Object.defineProperty(process, "platform", real);
    }
  }, 120_000);

  it("settings resolve to a provider and model", async () => {
    const base: Settings = JSON.parse(JSON.stringify(getSettings()));
    const cases: Array<[string, Partial<Settings>]> = [
      ["defaults", {}],
      ["gemini", { provider: "gemini" }],
      ["openrouter with a foreign model id", { provider: "openrouter", proModel: "gemini-pro-x", flashModel: "gemini-flash-x" }],
      ["ollama", { provider: "ollama", ollamaBaseUrl: "http://127.0.0.1:11434" }],
      ["claude code", { provider: "claudeCode" }],
    ];
    const out: Record<string, unknown> = {};
    for (const [label, patch] of cases) {
      const r = getAdapter({ ...base, ...patch } as Settings);
      out[label] = { provider: r.provider, adapter: r.adapter.name, keyConfigured: r.keyConfigured };
    }
    recorded["settings resolution"] = out;
  });

  afterAll(() => {
    if (process.env.UPDATE_GOLDEN === "1") {
      fs.writeFileSync(GOLDEN, `${JSON.stringify(recorded, null, 2)}\n`, "utf8");
    }
  });

  it("matches the recorded golden", () => {
    if (process.env.UPDATE_GOLDEN === "1") return;
    const pinned = JSON.parse(fs.readFileSync(GOLDEN, "utf8")) as Record<string, unknown>;
    expect(Object.keys(recorded)).toEqual(Object.keys(pinned));
    for (const name of Object.keys(pinned)) {
      expect(flatten(recorded[name]), name).toEqual(flatten(pinned[name]));
    }
  });
});
