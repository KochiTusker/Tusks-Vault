#!/usr/bin/env node
/**
 * Opt-in auto-push: after a commit, push that branch to the dev repository so
 * it always holds the latest local work. Run by scripts/hooks/post-commit;
 * the decisions live in scripts/lib/auto-push.mjs.
 *
 * Off until a clone opts in:
 *
 *     git config tusks.autoPush true      # on, this clone only
 *     git config --unset tusks.autoPush   # off
 *
 * Usage: node scripts/auto-push.mjs
 *   Queues the current branch and pushes it in the background; this is what
 *   the hook runs, and running it by hand pushes now without a commit.
 *   (`--drain` is the background half, started by the first; not for hand use.)
 *
 * The push is an ordinary `git push` without --no-verify, so the pre-push
 * stage runs exactly as it does by hand and can refuse it. A refused or failed
 * push stays local and is retried on the next commit. Everything is logged to
 * `auto-push.log` in the git directory, because a background job has no
 * terminal to print to.
 */
import { spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanGitEnv } from "./lib/clean-git-env.mjs";
import {
  IN_PROGRESS_MARKERS,
  OPT_IN_KEY,
  checkVisibility,
  decide,
  pushArgs,
  resolveTarget,
  visibilityRefusal,
} from "./lib/auto-push.mjs";

const SCRIPT = fileURLToPath(import.meta.url);
/** A lock older than this belongs to a pusher that died (machine shut down
 *  mid-push); left in place it would stop every later push without a word. */
const STALE_LOCK_MS = 60 * 60 * 1000;

// Hooks receive GIT_DIR, GIT_INDEX_FILE and friends. Carried into the push,
// they would reach the test suite the pre-push stage runs, whose fixture
// repositories would then act on this repository instead of their own.
const env = cleanGitEnv({ GIT_TERMINAL_PROMPT: "0" });

function git(args, opts = {}) {
  const r = spawnSync("git", args, { encoding: "utf8", env, ...opts });
  return { status: r.status, stdout: (r.stdout ?? "").trim() };
}

const gitDir = git(["rev-parse", "--path-format=absolute", "--git-dir"]).stdout;
const commonDir = git([
  "rev-parse",
  "--path-format=absolute",
  "--git-common-dir",
]).stdout;
const repoRoot = git(["rev-parse", "--show-toplevel"]).stdout;
if (!gitDir || !commonDir || !repoRoot) process.exit(0);

const logFile = path.join(commonDir, "auto-push.log");
const queueFile = path.join(commonDir, "auto-push.queue");
const lockDir = path.join(commonDir, "auto-push.lock");

function note(message) {
  appendFileSync(
    logFile,
    `${new Date().toISOString()} auto-push: ${message}\n`,
  );
}

function takeLock() {
  try {
    if (Date.now() - statSync(lockDir).mtimeMs > STALE_LOCK_MS) {
      rmdirSync(lockDir);
      note("cleared an abandoned lock");
    }
  } catch {
    // No lock yet.
  }
  try {
    mkdirSync(lockDir);
    return true;
  } catch {
    return false;
  }
}

const releaseLock = () => rmSync(lockDir, { recursive: true, force: true });

// Test seams only: the suite points these at a stub so it never reaches the
// network. Whoever can set this process's environment can already push.
const ghBin = process.env.TUSKS_AUTOPUSH_GH || "gh";
const visibilityIo = {
  apiBase: process.env.TUSKS_AUTOPUSH_API || "https://api.github.com",
  runGh: (args) => {
    const r = spawnSync(ghBin, args, {
      encoding: "utf8",
      env,
      windowsHide: true,
      timeout: 30_000,
    });
    if (r.error) throw r.error;
    return { status: r.status, stdout: r.stdout ?? "" };
  },
  fetchRepo: (url) =>
    fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "auto-push",
      },
      signal: AbortSignal.timeout(20_000),
    }),
};

async function drain(target) {
  do {
    while (existsSync(queueFile)) {
      const work = `${queueFile}.work`;
      renameSync(queueFile, work);
      const branches = [
        ...new Set(readFileSync(work, "utf8").split("\n").filter(Boolean)),
      ];
      rmSync(work, { force: true });
      const visibility = await checkVisibility(target, visibilityIo);
      if (visibility !== "private") {
        note(visibilityRefusal(visibility, target));
        continue;
      }
      for (const branch of branches) {
        if (
          git(["show-ref", "--verify", "--quiet", `refs/heads/${branch}`])
            .status !== 0
        )
          continue;
        note(`pushing '${branch}' to origin`);
        const out = openSync(logFile, "a");
        const r = spawnSync("git", pushArgs(branch), {
          cwd: repoRoot,
          env,
          stdio: ["ignore", out, out],
        });
        note(
          r.status === 0
            ? `pushed '${branch}'`
            : `push of '${branch}' FAILED (see above). It stays local; the next commit retries.`,
        );
      }
    }
    releaseLock();
    // A commit that queued itself after the last check, while the lock was
    // still held, left without pushing; take it rather than strand it.
  } while (existsSync(queueFile) && takeLock());
}

const configuredUrl =
  git(["config", "--get", "remote.origin.pushurl"]).stdout ||
  git(["config", "--get", "remote.origin.url"]).stdout;
const effectiveUrl = git(["remote", "get-url", "--push", "origin"]).stdout;

if (process.argv.includes("--drain")) {
  // Started by the run below, which already holds the lock for us. Origin is
  // checked again: it may have changed since the commit was queued.
  const target = resolveTarget({ configuredUrl, effectiveUrl });
  if (target.ok) {
    await drain(target);
  } else {
    note(`refused: ${target.reason}`);
    releaseLock();
  }
  process.exit(0);
}

const branch = git(["symbolic-ref", "--quiet", "--short", "HEAD"]).stdout;
const verdict = decide({
  optIn: git(["config", "--bool", OPT_IN_KEY]).stdout,
  branch,
  inProgress: IN_PROGRESS_MARKERS.find((m) => existsSync(path.join(gitDir, m))),
  upstreamRemote: branch
    ? git(["config", `branch.${branch}.remote`]).stdout
    : "",
  configuredUrl,
  effectiveUrl,
});

if (!verdict.ok) {
  if (!verdict.quiet) note(verdict.reason);
  process.exit(0);
}

appendFileSync(queueFile, `${branch}\n`);
if (takeLock()) {
  if (process.env.TUSKS_AUTOPUSH_FOREGROUND === "1") {
    // Tests only: the same work, without the detach, so they can assert on it.
    await drain({ owner: verdict.owner, repo: verdict.repo });
  } else {
    // The lock passes to the child. Detached with no inherited stdio, so the
    // commit returns at once and editors waiting on the hook are not held.
    const out = openSync(logFile, "a");
    spawn(process.execPath, [SCRIPT, "--drain"], {
      cwd: repoRoot,
      env,
      detached: true,
      stdio: ["ignore", out, out],
      windowsHide: true,
    }).unref();
  }
}
