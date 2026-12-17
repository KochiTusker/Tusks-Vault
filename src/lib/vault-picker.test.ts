import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const chooseFolderInBrowser = vi.fn();
const sendFolderToVault = vi.fn();
vi.mock("./browser-folder", () => ({ chooseFolderInBrowser, sendFolderToVault }));

const { pickVault, useVault } = await import("./vault-picker");

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  chooseFolderInBrowser.mockReset();
  sendFolderToVault.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe("pickVault", () => {
  it("opens the computer's folder window and answers its path", async () => {
    const fetchMock = vi.fn(async () => json({ ok: true, path: "/vaults/Vault-Alpha" }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await pickVault("computer", () => {})).toEqual({ kind: "path", path: "/vaults/Vault-Alpha" });
    expect(fetchMock).toHaveBeenCalledWith("/api/obsidian/pick-folder", expect.objectContaining({ method: "POST" }));
    expect(chooseFolderInBrowser).not.toHaveBeenCalled();
  });

  it("answers null when the computer's window is closed without choosing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ ok: false, reason: "cancelled" })));
    expect(await pickVault("computer", () => {})).toBeNull();
  });

  it("throws the server's reason when the window cannot open", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ ok: false, reason: "error", detail: "No screen." })));
    await expect(pickVault("computer", () => {})).rejects.toThrow("No screen.");
  });

  it("opens the browser's folder window and sends the notes anywhere else", async () => {
    const folder = { name: "Vault-Alpha", files: [] };
    chooseFolderInBrowser.mockResolvedValue(folder);
    sendFolderToVault.mockResolvedValue({ inspection: { ok: true, path: "/tmp/copy" }, skipped: 2 });
    const progress = vi.fn();
    expect(await pickVault("browser", progress)).toEqual({
      kind: "copy",
      folder,
      inspection: { ok: true, path: "/tmp/copy" },
      skipped: 2,
    });
    expect(sendFolderToVault).toHaveBeenCalledWith(folder, progress);
  });

  it("answers null when the browser's window is closed", async () => {
    chooseFolderInBrowser.mockResolvedValue(null);
    expect(await pickVault(undefined, () => {})).toBeNull();
    expect(sendFolderToVault).not.toHaveBeenCalled();
  });
});

describe("useVault", () => {
  it("makes the vault the source and answers null", async () => {
    const fetchMock = vi.fn(async () => json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await useVault("/vaults/Vault-Alpha")).toBeNull();
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(body).toEqual({ source: "obsidian", path: "/vaults/Vault-Alpha", useVaultMap: true });
  });

  it("answers the server's refusal", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "That folder is not there." }, 400)));
    expect(await useVault("/nope")).toBe("That folder is not there.");
  });
});
