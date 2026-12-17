import { describe, expect, it } from "vitest";
import { compareRecordings, diff, judge, normalise } from "./lib.mjs";

describe("normalise", () => {
  it("replaces sandbox paths in either slash style and doubled backslashes", () => {
    const subs = { "C:\\tmp\\lore": "<LORE>" };
    expect(normalise("C:\\tmp\\lore\\a\\b.md", subs)).toBe("<LORE>/a/b.md");
    expect(normalise("C:/tmp/lore/a.md", subs)).toBe("<LORE>/a.md");
    expect(normalise(JSON.stringify("C:\\tmp\\lore\\a.md"), subs)).toBe('"<LORE>/a.md"');
  });

  it("matches the same run on Linux and Windows", () => {
    const linux = normalise({ path: "/tmp/x/lore/a.md" }, { "/tmp/x/lore": "<LORE>" });
    const windows = normalise({ path: "D:\\t\\lore\\a.md" }, { "D:\\t\\lore": "<LORE>" });
    expect(linux).toEqual(windows);
  });

  it("blanks times, ids and volatile keys, and sorts keys", () => {
    const out = normalise({ b: "at 2026-12-15T10:00:00.000Z", a: "id 123e4567-e89b-42d3-a456-426614174000", createdAt: 5 });
    expect(Object.keys(out)).toEqual(["a", "b", "createdAt"]);
    expect(out).toEqual({ a: "id <UUID>", b: "at <TIME>", createdAt: "<VOLATILE>" });
  });
});

it("blanks the per-question fence token and clock-made ids", () => {
  expect(normalise("<<<ASKER-f49475e99d>>> q <<<ASKER-f49475e99d>>>")).toBe("<<<ASKER-<NONCE>>>> q <<<ASKER-<NONCE>>>>");
  expect(normalise({ id: "1797350947451" })).toEqual({ id: "<EPOCH>" });
});

describe("diff", () => {
  it("names the path that changed", () => {
    expect(diff({ a: [1, { b: "x" }] }, { a: [1, { b: "y" }] })).toEqual([{ at: "$.a[1].b", before: "x", after: "y" }]);
  });
  it("reports added and removed keys and length changes", () => {
    expect(diff({ a: 1 }, { b: 1 }).map((d) => d.at)).toEqual(["$.a", "$.b"]);
    expect(diff([1], [1, 2]).map((d) => d.at)).toEqual(["$.length"]);
  });
});

describe("judge", () => {
  it("passes an answer that meets every expectation", () => {
    expect(judge({ answered: true, mentions: ["gate"], citations: false, loreGap: false }, { answered: true, text: "PC-Alpha guards the gate." })).toEqual([]);
  });
  it("catches a kept citation, a missing fact and a wrong gap flag", () => {
    const f = judge({ mentions: ["dusk"], citations: false, loreGap: true }, { answered: true, text: "The gate. [characters.md]" });
    expect(f).toHaveLength(3);
  });
  it("checks a skip instead of an answer", () => {
    expect(judge({ skipped: "paused" }, { answered: false, skipped: "paused" })).toEqual([]);
    expect(judge({ skipped: "paused" }, { answered: true, text: "hi" })).toHaveLength(1);
  });
});

describe("compareRecordings", () => {
  it("exact mode fails on any difference", () => {
    const a = { mode: "exact", data: { asks: [{ sent: ["x"] }] } };
    const b = { mode: "exact", data: { asks: [{ sent: ["y"] }] } };
    expect(compareRecordings(a, a)).toEqual([]);
    expect(compareRecordings(a, b)).toHaveLength(1);
  });
  it("live mode compares the dashboard exactly and the replies by their checks", () => {
    const ok = { mode: "live", data: { api: { s: 1 }, asks: [{ scenario: "s", question: "q", failures: [] }] } };
    const bad = { mode: "live", data: { api: { s: 1 }, asks: [{ scenario: "s", question: "q", failures: ["no fact"] }] } };
    expect(compareRecordings(ok, ok)).toEqual([]);
    expect(compareRecordings(ok, bad)).toEqual(['after: s / "q": no fact']);
  });
  it("refuses to compare an exact recording with a live one", () => {
    expect(compareRecordings({ mode: "exact", data: {} }, { mode: "live", data: {} })).toHaveLength(1);
  });
});
