// One question is embedded once: the vault selection and the clarification
// lookup both ask for the same text, and a deterministic model gives the same
// vector both times. Pinned without loading the real model.
import { beforeEach, describe, expect, it, vi } from "vitest";

const model = vi.hoisted(() => ({
  calls: [] as string[],
  fail: new Set<string>(),
  hold: new Map<string, Promise<void>>(),
}));
vi.mock("@huggingface/transformers", () => ({
  env: {},
  pipeline: async () => async (text: string) => {
    model.calls.push(text);
    const fails = model.fail.has(text); // decided when the call starts
    await model.hold.get(text);
    if (fails) throw new Error("model failed");
    return { data: new Float32Array([text.length, 1]) };
  },
}));

const { embed } = await import("./index");

beforeEach(() => {
  model.calls = [];
  model.fail.clear();
  model.hold.clear();
});

describe("embed", () => {
  it("embeds a repeated text once and returns the same vector each time", async () => {
    const a = await embed("Who leads Order-Kappa?");
    const b = await embed("Who leads Order-Kappa?");
    expect(Array.from(b)).toEqual(Array.from(a));
    expect(model.calls).toEqual(["Who leads Order-Kappa?"]);
  });

  it("hands each caller its own copy", async () => {
    const a = await embed("copy me");
    a[0] = 99;
    expect((await embed("copy me"))[0]).toBe("copy me".length);
  });

  it("does not remember a failure", async () => {
    model.fail.add("flaky");
    await expect(embed("flaky")).rejects.toThrow("model failed");
    model.fail.clear();
    expect(Array.from(await embed("flaky"))).toEqual(["flaky".length, 1]);
    expect(model.calls).toEqual(["flaky", "flaky"]);
  });

  it("forgets the least recently used text past 32", async () => {
    for (let i = 0; i < 33; i++) await embed(`q${i}`);
    model.calls = [];
    await embed("q32");
    await embed("q0");
    expect(model.calls).toEqual(["q0"]);
  });

  it("keeps a text that was used recently, and holds exactly 32", async () => {
    for (let i = 0; i < 32; i++) await embed(`r${i}`);
    await embed("r0"); // touched: now the most recent
    await embed("r32"); // evicts r1, the least recent
    model.calls = [];
    await embed("r0");
    await embed("r2");
    expect(model.calls).toEqual([]);
    await embed("r1");
    expect(model.calls).toEqual(["r1"]);
  });

  it("a late failure does not drop a newer vector for the same text", async () => {
    let release!: () => void;
    model.hold.set("slow", new Promise<void>(r => (release = r)));
    model.fail.add("slow");
    const first = embed("slow");
    for (let i = 0; i < 32; i++) await embed(`s${i}`); // evicts the pending "slow"
    model.hold.delete("slow");
    model.fail.clear();
    await embed("slow"); // a fresh, successful vector
    release();
    await expect(first).rejects.toThrow("model failed");
    model.calls = [];
    await embed("slow");
    expect(model.calls).toEqual([]);
  });

  it("still refuses empty input", async () => {
    await expect(embed("  ")).rejects.toThrow("empty input");
  });
});
