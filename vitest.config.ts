import { defineConfig } from "vitest/config";

// Vitest config for the test suite: the server, the shared and src/lib pure
// helpers, the scripts, and the dashboard as a whole (src/__golden__/, which
// draws it in jsdom and presses every button). React components have no unit
// tests of their own.
//
// Kept separate from vite.config.ts so test settings don't intermingle with
// the frontend build.
export default defineConfig({
  test: {
    environment: "node",
    // Runs before every test file, and before any application module is
    // imported. Redirects the lore folder, the config dir and settings.json
    // into a throwaway sandbox, then ASSERTS the redirect took — so a suite
    // can never read the operator's real campaign. Removing this line puts
    // `npm test` back to ingesting whatever vault settings.json names; a
    // security contract asserts it is still here.
    setupFiles: ["./vitest.setup.ts"],
    include: [
      "server/**/*.test.ts",
      // Shared pure helpers used by the frontend. No DOM needed, so they run
      // in the same node environment as everything else.
      "src/lib/**/*.test.ts",
      // The dashboard screens, drawn in jsdom against the API golden's answers.
      "src/__golden__/**/*.test.tsx",
      // What the dashboard and the server both load: types and pure logic.
      "shared/**/*.test.ts",
      // Repo-maintenance scripts are plain .mjs but ship with their own
      // vitest suites so changes to shared script modules are caught by
      // `npm test`.
      "scripts/**/*.test.mjs",
      // The house-rule tests (feature registry, ownership, boundaries). Dev-only
      // like the rest of docs/dev/, so a release tree simply has none.
      "docs/dev/**/*.test.ts",
    ],
    // Keep test runs deterministic — no parallel file execution.
    //
    // Suites and tests WITHIN a file are also sequential: that is Vitest's
    // default (`sequence.concurrent: false`) and nothing here opts into
    // `.concurrent`. An earlier version of this comment claimed the opposite,
    // which matters because that guarantee is what licenses the
    // `process.platform` overrides in port.test.ts and win-spawn.test.ts — a
    // reader who believed the old comment would think those could interleave.
    fileParallelism: false,

    // Vitest defaults (5s test / 10s hook) are too tight for this suite, which
    // does real filesystem work rather than mocking it — the Obsidian vault
    // tests write ~120 notes and build a vault map in a `beforeEach`, so that
    // runs once per test in the block.
    //
    // This is not hypothetical tuning: that hook completes in well under a
    // second on an idle machine and still blew the 10s default when the suite
    // ran alongside another heavy task. CI runs this matrix on windows-latest,
    // where writing 121 files is slower again and a noisy neighbour is normal,
    // so the margin needed to be real rather than nominal.
    //
    // Deliberately generous rather than just-enough. These are backstops
    // against a genuine hang, not performance budgets — nothing here is
    // *expected* to take seconds, so a test that approaches these numbers is
    // telling you something regardless of whether it passes.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
