import { describe, expect, it, vi } from "vitest";
import { checkLatestRelease, isNewer, runsInContainer } from "./container-update";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const answer = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("checkLatestRelease", () => {
  it("reports a newer release", async () => {
    expect(await checkLatestRelease("1.2.0", answer({ version: "1.2.1" }))).toEqual({ ok: true, latest: "1.2.1", updateAvailable: true });
  });
  it("reports up to date for the same version", async () => {
    expect(await checkLatestRelease("1.2.1", answer({ version: "1.2.1" }))).toEqual({ ok: true, latest: "1.2.1", updateAvailable: false });
  });
  it("does not call an older release an update", async () => {
    expect((await checkLatestRelease("1.3.0", answer({ version: "1.2.9" })))).toMatchObject({ ok: true, updateAvailable: false });
  });
  it("reports a failed fetch", async () => {
    const failing = vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect(await checkLatestRelease("1.2.0", failing)).toMatchObject({ ok: false });
    expect(await checkLatestRelease("1.2.0", answer({}, 503))).toMatchObject({ ok: false });
    expect(await checkLatestRelease("1.2.0", answer({ version: "nonsense" }))).toMatchObject({ ok: false });
  });
});

describe("isNewer", () => {
  it("compares each part as a number", () => {
    expect(isNewer("1.10.0", "1.9.9")).toBe(true);
    expect(isNewer("v1.2.1", "1.2.0")).toBe(true);
    expect(isNewer("1.2.0", "1.2.0")).toBe(false);
  });
});

describe("runsInContainer", () => {
  it("is false in a git checkout", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-ct-"));
    fs.mkdirSync(path.join(dir, ".git"));
    expect(runsInContainer(dir)).toBe(false);
    fs.rmSync(dir, { recursive: true });
  });
});
