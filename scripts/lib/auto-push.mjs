// Decisions behind the opt-in auto-push (scripts/auto-push.mjs, run by the
// post-commit hook): whether a commit may be pushed, and where.
//
// WHY THIS EXISTS
// ===============
// The dev repository should always hold the latest local work, so work can
// continue from GitHub on any machine. Pushing by hand
// after every commit is the step that gets forgotten. This automates that one
// push, and nothing else.
//
// WHAT IT WILL NEVER DO
// =====================
// Push anywhere but `origin`, push a repository GitHub does not confirm is
// private, push a tag, force, or skip the pre-push stage. A public repository
// is only ever reached through the release process with every scan, so a dev
// repository that became public, by mistake or on purpose, is treated as
// public and left alone.
//
// Kept free of I/O, like fast-forward-guard.mjs: git, gh and the network are
// passed in, so every refusal is unit-tested against fakes and the script
// stays a thin wrapper.

/** The one repository this clone may auto-push to. */
export const DEV_REPO = "tusks-vault-dev";

/** `git config` key a clone sets to opt in. Off unless exactly "true". */
export const OPT_IN_KEY = "tusks.autoPush";

/** Operations during which a commit is a step, not a result to publish. */
export const IN_PROGRESS_MARKERS = [
  "rebase-merge",
  "rebase-apply",
  "MERGE_HEAD",
  "CHERRY_PICK_HEAD",
  "REVERT_HEAD",
  "BISECT_LOG",
];

const GITHUB_URL =
  /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/;

/** owner/repo from a GitHub remote URL, or null for anything else. */
export function parseGitHubRemote(url) {
  const m = GITHUB_URL.exec(String(url ?? "").trim());
  return m ? { owner: m[1], repo: m[2] } : null;
}

/**
 * The GitHub repository origin names, if it is the dev repository.
 *
 * `configuredUrl` is origin's URL as written in config; `effectiveUrl` is
 * where git will actually send it after any `url.*.insteadOf` rewrite. Both
 * must name the dev repository: the first is what GitHub is asked about, the
 * second is where the bytes go.
 *
 * @returns {{ok: true, owner: string, repo: string} | {ok: false, reason: string}}
 */
export function resolveTarget({ configuredUrl, effectiveUrl }) {
  if (!configuredUrl || !effectiveUrl)
    return { ok: false, reason: "this clone has no origin remote" };
  const gh = parseGitHubRemote(configuredUrl);
  if (!gh)
    return { ok: false, reason: "origin is not a GitHub repository URL" };
  const lastSegment = String(effectiveUrl)
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .split(/[/:\\]/)
    .pop();
  if (
    gh.repo.toLowerCase() !== DEV_REPO ||
    String(lastSegment).toLowerCase() !== DEV_REPO
  ) {
    return { ok: false, reason: `origin is not the ${DEV_REPO} repository` };
  }
  return { ok: true, owner: gh.owner, repo: gh.repo };
}

/**
 * Whether the commit just made may be queued for a push. `quiet` refusals are
 * the ordinary cases (not opted in, mid-rebase) and are not logged.
 *
 * @returns {{ok: true, owner: string, repo: string} | {ok: false, reason: string, quiet?: boolean}}
 */
export function decide({
  optIn,
  branch,
  inProgress,
  upstreamRemote,
  configuredUrl,
  effectiveUrl,
}) {
  if (optIn !== "true")
    return { ok: false, quiet: true, reason: "not opted in" };
  if (!branch) return { ok: false, quiet: true, reason: "detached HEAD" };
  if (inProgress)
    return { ok: false, quiet: true, reason: `${inProgress} in progress` };
  if (upstreamRemote && upstreamRemote !== "origin") {
    return {
      ok: false,
      reason: `skipped '${branch}': its upstream is '${upstreamRemote}', not origin`,
    };
  }
  const target = resolveTarget({ configuredUrl, effectiveUrl });
  if (!target.ok) {
    const verb = target.reason.startsWith("this clone") ? "skipped" : "refused";
    return { ok: false, reason: `${verb} '${branch}': ${target.reason}` };
  }
  return target;
}

/**
 * Ask GitHub whether owner/repo is private.
 *
 * Signed-in `gh` is asked first. Without it, a plain API request: "private":
 * true in the body, or a 404 (what GitHub gives for a repository the public
 * cannot read). Anything else, including no network, is "unknown", which the
 * caller treats as public.
 *
 * @param {object} io
 * @param {(args: string[]) => {status: number|null, stdout: string}} io.runGh
 * @param {(url: string) => Promise<{status: number, text: () => Promise<string>}>} io.fetchRepo
 * @param {string} [io.apiBase]  only tests point this elsewhere
 * @returns {Promise<"private" | "public" | "unknown">}
 */
export async function checkVisibility(
  { owner, repo },
  { runGh, fetchRepo, apiBase = "https://api.github.com" },
) {
  try {
    const r = runGh(["api", `repos/${owner}/${repo}`, "--jq", ".private"]);
    const out = String(r?.stdout ?? "").trim();
    if (r?.status === 0 && out === "true") return "private";
    if (r?.status === 0 && out === "false") return "public";
  } catch {
    // gh not installed: fall through to the API.
  }
  try {
    const res = await fetchRepo(`${apiBase}/repos/${owner}/${repo}`);
    if (res.status === 404) return "private";
    if (res.status === 200) {
      // Usually public, but a proxy or credential helper can authenticate the
      // request, so the body's own answer decides.
      const body = await res.text();
      if (/"private"\s*:\s*true/.test(body)) return "private";
      if (/"private"\s*:\s*false/.test(body)) return "public";
    }
  } catch {
    // Offline or blocked.
  }
  return "unknown";
}

/** Log line for a visibility that is not a confirmed "private". */
export function visibilityRefusal(visibility, { owner, repo }) {
  return visibility === "public"
    ? `refused: GitHub reports ${owner}/${repo} is PUBLIC. Not auto-pushing; a public push needs every scan and the release review.`
    : `refused: could not confirm ${owner}/${repo} is private (offline, or GitHub unreachable). Nothing pushed; the next commit retries.`;
}

/** The only push this tool ever makes: one branch, by name, to origin. */
export function pushArgs(branch) {
  return [
    "push",
    "--no-follow-tags",
    "origin",
    `refs/heads/${branch}:refs/heads/${branch}`,
  ];
}
