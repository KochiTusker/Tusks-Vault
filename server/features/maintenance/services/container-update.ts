// Updates when Tusk's Vault runs in its container image.
//
// An image is replaced, not pulled into: the app inside has no git checkout
// and no way to rebuild itself (and is never handed the Docker socket, which
// would be control of the whole computer). So the dashboard only says whether
// a newer release exists and links the steps. Nothing here updates anything.
//
// The check runs only when the user presses Check: one GET of the public
// repository's package.json, no identifiers sent, no background polling.

import { existsSync } from "node:fs";
import path from "node:path";
import { canOpenFolderWindow } from "../../../platform/folder-dialog";

/** Where the steps live: one page, so changing them changes one file. */
export const DOCKER_UPDATE_URL = "https://kochitusker.github.io/Tusks-Vault/docs/getting-started/docker/#updating";
const LATEST_PACKAGE_URL = "https://raw.githubusercontent.com/KochiTusker/Tusks-Vault/main/package.json";

/** True when this server is the container image: it has no screen to show a
 *  folder window on (the signal that makes the dashboard open the browser's
 *  window instead) and no .git folder (an image is built without one, so a
 *  headless install that was cloned keeps its updater). */
export function runsInContainer(cwd: string = process.cwd()): boolean {
  return !canOpenFolderWindow() && !existsSync(path.join(cwd, ".git"));
}

function parseVersion(v: string): number[] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** True when `latest` is a higher release than `current`. */
export function isNewer(latest: string, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

export type LatestRelease =
  | { ok: true; latest: string; updateAvailable: boolean }
  | { ok: false; error: string };

export async function checkLatestRelease(
  current: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LatestRelease> {
  try {
    const res = await fetchImpl(LATEST_PACKAGE_URL, { signal: AbortSignal.timeout(10_000), headers: { Accept: "application/json" } });
    if (!res.ok) return { ok: false, error: `GitHub answered HTTP ${res.status}.` };
    const pkg = (await res.json()) as { version?: unknown };
    const latest = typeof pkg.version === "string" ? pkg.version : "";
    if (!parseVersion(latest)) return { ok: false, error: "The latest version could not be read." };
    return { ok: true, latest, updateAvailable: isNewer(latest, current) };
  } catch (err) {
    return { ok: false, error: `Could not reach GitHub: ${(err as Error).message}` };
  }
}

export interface ContainerUpdateStatus {
  container: true;
  current: string;
  updateUrl: string;
  /** Only present after a Check (`?fetch=1`). */
  result?: LatestRelease;
}
