// The opt-in auto-push. What matters is what it refuses, so most cases are
// refusals: off unless the clone opts in, never anywhere but the dev
// repository, never a repository GitHub does not confirm is private, never a
// tag, and never around the checks a push runs.
//
// The decisions are unit-tested against fakes; the end-to-end cases run the
// real hook against throwaway repositories, with `gh` pointed at nothing and
// the GitHub API at a local stub, so the suite never reaches the network.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFile, execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { cleanGitEnv } from "./clean-git-env.mjs";
import {
  DEV_REPO,
  checkVisibility,
  decide,
  parseGitHubRemote,
  pushArgs,
  resolveTarget,
} from "./auto-push.mjs";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
const PUBLIC_REPO = "tusks-vault";
const DEV_URL = `https://github.com/Owner/${DEV_REPO}.git`;
// Assembled, so the literal user@host forms never read as addresses.
const AT_GITHUB = "@" + "github.com";

describe("parseGitHubRemote", () => {
  it.each([
    [`https://github.com/Owner/${DEV_REPO}.git`, "Owner", DEV_REPO],
    [`https://github.com/Owner/${DEV_REPO}`, "Owner", DEV_REPO],
    [`https://token${AT_GITHUB}/Owner/${DEV_REPO}.git`, "Owner", DEV_REPO],
    [`git${AT_GITHUB}:Owner/${DEV_REPO}.git`, "Owner", DEV_REPO],
    [`ssh://git${AT_GITHUB}/Owner/${DEV_REPO}.git`, "Owner", DEV_REPO],
  ])("reads %s", (url, owner, repo) => {
    expect(parseGitHubRemote(url)).toEqual({ owner, repo });
  });

  it.each([
    `https://gitlab.com/Owner/${DEV_REPO}.git`,
    `file:///tmp/${DEV_REPO}.git`,
    "",
    "https://github.com/Owner",
  ])("rejects %s", (url) => {
    expect(parseGitHubRemote(url)).toBeNull();
  });
});

describe("decide", () => {
  const base = {
    optIn: "true",
    branch: "main",
    inProgress: undefined,
    upstreamRemote: "",
    configuredUrl: DEV_URL,
    effectiveUrl: DEV_URL,
  };

  it("allows a committed branch on a dev origin", () => {
    expect(decide(base)).toEqual({ ok: true, owner: "Owner", repo: DEV_REPO });
  });

  it("is off unless the clone opted in", () => {
    for (const optIn of ["", "false", "yes"])
      expect(decide({ ...base, optIn })).toMatchObject({
        ok: false,
        quiet: true,
      });
  });

  it("skips a detached HEAD and any operation in progress", () => {
    expect(decide({ ...base, branch: "" }).ok).toBe(false);
    expect(decide({ ...base, inProgress: "rebase-merge" }).ok).toBe(false);
  });

  it("skips a branch whose upstream is another remote", () => {
    expect(decide({ ...base, upstreamRemote: "public" }).reason).toMatch(
      /upstream is 'public'/,
    );
  });

  it("refuses an origin that is not the dev repository, however it is spelled", () => {
    expect(
      decide({
        ...base,
        configuredUrl: `https://github.com/Owner/${PUBLIC_REPO}.git`,
      }).ok,
    ).toBe(false);
    expect(
      decide({
        ...base,
        effectiveUrl: `https://github.com/Owner/${PUBLIC_REPO}.git`,
      }).ok,
    ).toBe(false);
    expect(
      decide({ ...base, configuredUrl: `file:///tmp/${DEV_REPO}.git` }).reason,
    ).toMatch(/not a GitHub/);
  });

  it("refuses when there is no origin", () => {
    expect(resolveTarget({ configuredUrl: "", effectiveUrl: "" }).ok).toBe(
      false,
    );
  });
});

describe("checkVisibility", () => {
  const target = { owner: "Owner", repo: DEV_REPO };
  const gh = (status, stdout) => () => ({ status, stdout });
  const noGh = () => {
    throw new Error("ENOENT");
  };
  const api =
    (status, body = "") =>
    async () => ({ status, text: async () => body });
  const offline = async () => {
    throw new Error("offline");
  };

  it("trusts gh when it answers", async () => {
    expect(
      await checkVisibility(target, {
        runGh: gh(0, "true\n"),
        fetchRepo: offline,
      }),
    ).toBe("private");
    expect(
      await checkVisibility(target, {
        runGh: gh(0, "false\n"),
        fetchRepo: api(404),
      }),
    ).toBe("public");
  });

  it("without gh, reads the API: 404 or private:true is private", async () => {
    expect(
      await checkVisibility(target, { runGh: noGh, fetchRepo: api(404) }),
    ).toBe("private");
    expect(
      await checkVisibility(target, {
        runGh: noGh,
        fetchRepo: api(200, '{"private": true}'),
      }),
    ).toBe("private");
    expect(
      await checkVisibility(target, {
        runGh: gh(1, ""),
        fetchRepo: api(200, '{"private": false}'),
      }),
    ).toBe("public");
  });

  it("treats anything it cannot confirm as not private", async () => {
    expect(
      await checkVisibility(target, { runGh: noGh, fetchRepo: offline }),
    ).toBe("unknown");
    expect(
      await checkVisibility(target, { runGh: noGh, fetchRepo: api(403) }),
    ).toBe("unknown");
    expect(
      await checkVisibility(target, { runGh: noGh, fetchRepo: api(200, "{}") }),
    ).toBe("unknown");
  });
});

describe("pushArgs", () => {
  it("pushes one branch, by name, to origin, with no tags and no force", () => {
    expect(pushArgs("feature/x")).toEqual([
      "push",
      "--no-follow-tags",
      "origin",
      "refs/heads/feature/x:refs/heads/feature/x",
    ]);
  });
});

// ── End to end ────────────────────────────────────────────────────────────
const exec = promisify(execFile);
let tmp;
let api;
let apiAnswer;

function env() {
  return cleanGitEnv({
    GIT_CONFIG_GLOBAL: path.join(tmp, "no-global-config"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "test@example.com",
    TUSKS_AUTOPUSH_FOREGROUND: "1",
    TUSKS_AUTOPUSH_GH: path.join(tmp, "no-gh-here"),
    TUSKS_AUTOPUSH_API: `http://127.0.0.1:${api.address().port}`,
  });
}

const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, env: env(), encoding: "utf8" }).trim();
// Async, so the stub API in this process can answer while the hook runs.
const commit = async (work, msg = "change") => {
  writeFileSync(path.join(work, "file.txt"), `${msg} ${Math.random()}\n`);
  git(work, "add", "file.txt");
  await exec("git", ["commit", "-q", "-m", msg], { cwd: work, env: env() });
  return git(work, "rev-parse", "HEAD");
};

function setup(slug = DEV_REPO) {
  const remotes = path.join(tmp, "remotes");
  const origin = path.join(remotes, "Owner", `${slug}.git`);
  execFileSync("git", ["init", "--bare", "-q", origin], { env: env() });
  const work = path.join(tmp, "work");
  execFileSync("git", ["init", "-q", "-b", "main", work], { env: env() });
  git(work, "remote", "add", "origin", `https://github.com/Owner/${slug}.git`);
  // Push to the local bare repository while origin still reads as GitHub.
  git(
    work,
    "config",
    `url.${pathToFileURL(remotes).href}/.insteadOf`,
    "https://github.com/",
  );
  // The hook runs the script from the clone's own tree, so the fixture gets
  // copies of exactly the files under test (left untracked).
  mkdirSync(path.join(work, "scripts", "lib"), { recursive: true });
  for (const f of [
    "auto-push.mjs",
    "lib/auto-push.mjs",
    "lib/clean-git-env.mjs",
  ]) {
    copyFileSync(
      path.join(REPO_ROOT, "scripts", f),
      path.join(work, "scripts", f),
    );
  }
  const hook = path.join(work, ".git", "hooks", "post-commit");
  copyFileSync(path.join(REPO_ROOT, "scripts", "hooks", "post-commit"), hook);
  chmodSync(hook, 0o755);
  return { origin, work };
}

const refs = (dir) =>
  execFileSync("git", ["for-each-ref", "--format=%(refname) %(objectname)"], {
    cwd: dir,
    env: env(),
    encoding: "utf8",
  }).trim();
const log = (work) => {
  const p = path.join(work, ".git", "auto-push.log");
  return existsSync(p) ? readFileSync(p, "utf8") : "";
};

describe("auto-push, end to end", () => {
  beforeEach(async () => {
    tmp = mkdtempSync(path.join(tmpdir(), "auto-push-"));
    apiAnswer = { status: 404, body: "" };
    api = createServer((req, res) => {
      res.writeHead(apiAnswer.status, { "content-type": "application/json" });
      res.end(apiAnswer.body);
    });
    await new Promise((r) => api.listen(0, "127.0.0.1", r));
  });
  afterEach(async () => {
    await new Promise((r) => api.close(r));
    rmSync(tmp, { recursive: true, force: true });
  });

  it("does nothing until the clone opts in", async () => {
    const { origin, work } = setup();
    await commit(work);
    expect(refs(origin)).toBe("");
  });

  it("pushes the committed branch once enabled and confirmed private", async () => {
    const { origin, work } = setup();
    git(work, "config", "tusks.autoPush", "true");
    const sha = await commit(work);
    expect(refs(origin)).toBe(`refs/heads/main ${sha}`);
    expect(log(work)).toContain("pushed 'main'");
  });

  it("refuses when GitHub says the repository is public", async () => {
    apiAnswer = { status: 200, body: '{"private": false}' };
    const { origin, work } = setup();
    git(work, "config", "tusks.autoPush", "true");
    await commit(work);
    expect(refs(origin)).toBe("");
    expect(log(work)).toContain("PUBLIC");
  });

  it("refuses when visibility cannot be confirmed", async () => {
    apiAnswer = { status: 503, body: "" };
    const { origin, work } = setup();
    git(work, "config", "tusks.autoPush", "true");
    await commit(work);
    expect(refs(origin)).toBe("");
    expect(log(work)).toContain("could not confirm");
  });

  it("refuses the public repository even if GitHub called it private", async () => {
    const { origin, work } = setup(PUBLIC_REPO);
    git(work, "config", "tusks.autoPush", "true");
    await commit(work);
    expect(refs(origin)).toBe("");
    expect(log(work)).toContain("refused");
  });

  it("never pushes tags, even with push.followTags set", async () => {
    const { origin, work } = setup();
    await commit(work, "first");
    git(work, "tag", "-a", "v9.9.9", "-m", "tag");
    git(work, "config", "push.followTags", "true");
    git(work, "config", "tusks.autoPush", "true");
    await commit(work, "second");
    expect(refs(origin)).toMatch(/^refs\/heads\/main /);
    expect(refs(origin)).not.toContain("refs/tags/");
  });

  it("runs the push hooks, and a refusal there keeps the commit local", async () => {
    const { origin, work } = setup();
    const prePush = path.join(work, ".git", "hooks", "pre-push");
    // Leaves a mark rather than relying on its stderr reaching the log, which
    // Git for Windows does not always forward from a hook.
    writeFileSync(prePush, "#!/bin/sh\necho ran > .git/pre-push-ran\nexit 1\n");
    chmodSync(prePush, 0o755);
    git(work, "config", "tusks.autoPush", "true");
    await commit(work);
    expect(refs(origin)).toBe("");
    expect(existsSync(path.join(work, ".git", "pre-push-ran"))).toBe(true);
    expect(log(work)).toContain("FAILED");
  });
});
